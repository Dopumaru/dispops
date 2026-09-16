# Auditoria de capacidade — onde o sistema aperta primeiro

Levantamento feito em 09/2026 para responder uma pergunta específica: conforme o
uso cresce, o que estoura primeiro, e em que volume?

A conclusão curta é que **o Redis é o recurso mais apertado**, não o banco nem o
disco. E o gargalo não é o volume diário de mensagens, é o **tamanho da maior
campanha individual**.

## Números de referência (09/2026)

| Métrica | Valor |
|---|---|
| Mensagens entregues, total | ~17,8 milhões |
| Pico diário observado | ~321 mil |
| Campanhas simultâneas | 4 |
| Maior campanha observada | ~120 mil leads |
| Contatos em `dops_contacts` | ~322 mil |
| Banco em disco | 919 MB de 8 GB provisionados (11%) |
| Conexões Postgres | 13 de 60 |
| Supabase | t4g.micro, CPU ~1%, RAM 52% |
| Redis em uso / pico histórico | 39,6 MB / **490,3 MB** |
| RAM da máquina EasyPanel | 6,0 GB em uso de 22,9 GB |

Use isso como linha de base: as projeções abaixo partem daqui.

O pico de 490 MB do Redis é o número mais importante da tabela — é o único
valor medido de verdade contra o qual as estimativas abaixo podem ser
conferidas, e ele representa **~2% da RAM da máquina**.

## 1. Redis — o limite mais apertado

### Por que

Cada mensagem vira **um job do BullMQ**, e cada job carrega a **mensagem já
renderizada** (com `{first_name}` substituído), mais o token do bot, botões,
`fileUrl` e metadados. A personalização por lead exige isso: não dá para
compartilhar o texto entre jobs.

Ordem de grandeza por job, contando a estrutura que o BullMQ cria em volta:

| Mensagem | Por job no Redis |
|---|---|
| Texto curto, sem botões | ~700 bytes |
| Texto médio com 2 botões | ~1,2 KB |
| Texto longo com mídia e botões | ~1,8 KB |

### As contas que importam

| Cenário | Jobs na fila | Redis estimado |
|---|---|---|
| Campanha de 120 mil (observada hoje) | 120 mil | **85 – 215 MB** |
| 4 campanhas de 120 mil simultâneas | 480 mil | **340 – 860 MB** |
| Uma campanha no limite do CSV | 500 mil | **350 – 900 MB** |
| Sequência de 3 etapas, 100 mil leads | 300 mil | **210 – 540 MB** |

O `CSV_LEADS_LIMIT` é **500.000** por padrão (`api/server.js`). Uma única
campanha pode, sozinha, enfileirar meio milhão de jobs.

**Conferência contra o real (09/2026)**: o pico histórico medido foi de
490,3 MB, consistente com a linha "4 campanhas de 120 mil simultâneas"
(340–860 MB). As estimativas da tabela se sustentam — não são chute.

### O agravante das sequências

Sequências enfileiram **todas as etapas de todos os leads de uma vez**, com
`delay` em cada job. Um job com delay de 24h fica ocupando memória no Redis por
24 horas antes de ser processado. Uma sequência de 3 etapas com intervalo de
dias mantém centenas de milhares de jobs residentes durante todo o período.

### Configuração verificada (09/2026)

O `redis-dispops` estava rodando **sem `maxmemory` nenhum** (`0`, ou seja, sem
teto) e com política `noeviction`. Duas conclusões opostas:

- **A política estava certa.** `noeviction` faz o Redis recusar escrita ao
  encher — a campanha quebra na cara, com erro. A alternativa (`allkeys-lru` e
  parentes) **descartaria jobs em silêncio**: leads simplesmente não receberiam
  a mensagem, sem erro em log nenhum. Falhar alto é muito melhor que perder
  mensagem sem ninguém saber. Não mexer nisso.
- **Sem teto, `noeviction` não protege ninguém.** O Redis cresce até acabar a
  RAM da máquina — e aí quem morre pode ser outro serviço, não ele. Por isso
  ficou definido um `maxmemory` de **2 GB**: 4x o pico real de 490 MB, com
  folga confortável, e ainda longe dos 22,9 GB da máquina.

**Como o `maxmemory` está persistido**: no campo **Comando** do serviço
`redis-dispops` (EasyPanel → Avançado), junto com a senha:

```
--requirepass <senha> --maxmemory 2gb --maxmemory-policy noeviction
```

Isso importa porque `redis-cli config set maxmemory 2gb` **não sobrevive a
restart** — o container não tem `redis.conf`, então `config rewrite` falha com
`ERR The server is running without a config file`. O comando do container é o
único lugar onde a configuração é durável. Ao mexer nesse campo, **mantenha o
`--requirepass`**: ele substitui o comando inteiro, e omitir a senha sobe o
Redis aberto.

Para conferir a qualquer momento, no terminal do container do Redis:

```
redis-cli -a "$REDIS_PASSWORD" config get maxmemory
redis-cli -a "$REDIS_PASSWORD" config get maxmemory-policy
redis-cli -a "$REDIS_PASSWORD" info memory | grep -E 'used_memory_human|used_memory_peak_human'
```

### O que já está saudável

- **BullMQ descarta job concluído**: `removeOnComplete: { count: 100 }` e
  `removeOnFail: { count: 200 }` (`api/server.js`). A fila não acumula
  histórico — só os 100 últimos concluídos ficam.
- **Contadores por campanha** (`:counters`) expiram em 7 dias.
- **Lock de bot** expira em 12h (`BOT_LOCK_TTL`).
- **Estado do AIMD** é por token de bot, ou seja, limitado ao número de bots (7).

### Vazamento corrigido em 09/2026

A chave `dispops:campaign:{id}:failures` era um `RPUSH` com o chatId de cada
falha fatal, **sem TTL e sem nunca ser apagada**. Os IDs empilhados jamais eram
lidos de volta: a lista servia só para `LLEN` contar quantas falhas houve.
Virou um contador (`:fatal_count`) com TTL de 7 dias.

**Limpeza das listas antigas, já executada**: eram **1.318 chaves** órfãs, de um
total de 1.867 no banco inteiro — ou seja, **70% de tudo que havia no Redis era
lixo acumulado**. Depois da limpeza, `dbsize` caiu para ~549.

O comando, caso o padrão reapareça (não deve, mas fica registrado):

```
redis-cli -a "$REDIS_PASSWORD" --scan --pattern 'dispops:campaign:*:failures' | \
  xargs -r -n 500 redis-cli -a "$REDIS_PASSWORD" del
```

Use `--scan`, nunca `KEYS *`: o `KEYS` trava o Redis inteiro enquanto varre.

## 2. Memória do processo Node

`loadContactLeads` (`shared/supabase.js`) pagina a leitura do banco de 1000 em
1000, o que evita uma query gigante — mas **acumula o resultado inteiro num
array em memória** antes de devolver.

| Base de contatos | Array em memória | Pico durante o enfileiramento |
|---|---|---|
| 322 mil (hoje) | ~42 MB | ~85 MB |
| 1 milhão | ~130 MB | ~260 MB |
| 3 milhões | ~390 MB | ~780 MB |

O pico é aproximadamente o dobro porque a lista dos leads e os jobs montados a
partir dela coexistem por um instante. Isso acontece **dentro do processo da
API**, no caminho da requisição de criar campanha.

Hoje é irrelevante. A partir de ~1 milhão de contatos por workspace, vale
verificar o limite de memória do container `dispops-api` no EasyPanel. A solução,
se chegar lá, é enfileirar em streaming (processar cada página de 1000 e
descartar) em vez de montar o array completo.

## 3. Banco de dados

### Tabelas sem rotina de limpeza

Cinco rotinas de purge rodam no worker (`CAMPAIGN_RETENTION_DAYS` = 30,
`SENT_MESSAGES_RETENTION_DAYS` = 3, `MOD_FLAGS_RETENTION_DAYS` = 30). Elas cobrem
`dops_campaigns`, `dops_clicks`, `dops_sent_messages`, `dops_mod_flags` e
`dops_scheduled`.

Estas **crescem para sempre**, sem purge e sem nenhum caminho de exclusão no
código:

| Tabela | Situação | Risco real |
|---|---|---|
| `dops_group_sends` | Nenhum delete em lugar nenhum | Baixo — poucas linhas, cresce devagar |
| `dops_ab_tests` | Nenhum delete em lugar nenhum | Baixo — testes A/B são esporádicos |
| `dops_contacts` | Sem purge, por design | É o ativo do negócio, não deve ser purgado mesmo |
| `dops_list_leads` | Só sai por cascade, ao apagar a lista | Médio — 50 MB hoje, cresce a cada CSV importado |

Nenhuma é urgente. `dops_group_sends` e `dops_ab_tests` são candidatas naturais a
entrar no mesmo ciclo de purge dos outros, se um dia incomodarem.

### Disco

Projeção do maior consumidor, `dops_sent_messages`, que guarda 3 dias de
mensagens só para viabilizar o botão "Apagar mensagens":

| Volume diário | Tabela + índice | Banco total estimado |
|---|---|---|
| 321 mil (hoje) | ~360 MB | 919 MB |
| 1 milhão | ~1,1 GB | ~1,8 GB |
| 3 milhões | ~3,3 GB | ~4,2 GB |

Com 8 GB provisionados, **o disco não é o gargalo** nem triplicando o volume. Se
um dia apertar, baixar `SENT_MESSAGES_RETENTION_DAYS` de 3 para 1 corta essa
tabela em dois terços.

### Bloat por escrita intensa

`dops_sent_messages` insere e apaga ~321 mil linhas por dia. Esse churn gera
tuplas mortas que o autovacuum precisa recolher. Se o autovacuum ficar para trás,
a tabela incha mesmo com o purge funcionando. Sinal de alerta: a tabela crescer
no disco sem o volume diário ter crescido junto.

### Conexões

13 de 60 em uso. Cada worker abre conexões próprias, então o número escala com a
quantidade de workers (3 hoje) e com `WORKER_CONCURRENCY` (30 cada). Ao adicionar
worker, confira o total no painel do Supabase — estourar o limite derruba tudo de
uma vez, não degrada aos poucos.

## 4. Telegram

Limite externo, fora do controle do sistema. O rate-limit adaptativo (AIMD, em
`worker/worker.js`) já recua sozinho ao levar 429, e o estado é **por token de
bot**. Consequência prática: adicionar mais workers **não** aumenta a vazão de um
mesmo bot, só a de bots diferentes rodando em paralelo. Para escalar o envio de
uma campanha única, o caminho é mais bots, não mais workers.

## 5. O que monitorar, em ordem de prioridade

1. **`used_memory_peak` do Redis contra o `maxmemory` de 2 GB** — é o teto mais
   próximo. Hoje o pico é 490 MB (24% do teto). Se passar de ~1,4 GB (70%),
   revise antes de disparar campanha grande.
2. **Memória do container `dispops-api`** durante a criação de campanha grande.
3. **Disco do Supabase** — folgado hoje, só acompanhar a tendência.
4. **Conexões Postgres** ao adicionar worker.

## Resumo para decisão

O sistema tem folga confortável no volume atual — mais folga do que a primeira
leitura deste documento sugeria. Depois de medir, o pico real do Redis (490 MB)
é ~2% da RAM da máquina, e o vazamento que inflava o número foi corrigido.

A ordem em que as coisas apertam, se o uso crescer:

1. **Redis**, disparado pela maior campanha individual (não pelo total diário)
2. **Memória do Node**, quando a base de contatos passar de ~1 milhão
3. **Disco do Supabase**, só acima de ~3 milhões de mensagens por dia
4. **Conexões**, só ao multiplicar workers

Nenhum desses está próximo. Traduzindo em gatilho concreto: o Redis só vira
problema numa campanha de **~2 milhões de leads de uma vez** — bem acima do
`CSV_LEADS_LIMIT` de 500 mil, que já é o freio de fato.

### Ações executadas em 09/2026

- Vazamento de `:failures` corrigido no código e 1.318 chaves órfãs limpas.
- `maxmemory 2gb` persistido no comando do container (não via `config set`, que
  se perde no restart).
- `maxmemory-policy` confirmada como `noeviction` — mantida de propósito.

### Em aberto, a critério de quem operar

- **Limite de memória do container** `redis-dispops` (EasyPanel → Recursos):
  4096 MB é uma sugestão razoável. Mecanismo diferente do `maxmemory`: o cgroup
  mata o container, enquanto o `maxmemory` faz o Redis recusar escrita com
  elegância. Serve para proteger os outros serviços da máquina, não o Redis.
- **`db/migrations/0001`** (remoção do índice duplicado) ainda não aplicada em
  produção.
