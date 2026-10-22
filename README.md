# DispOps — Plataforma de Disparos em Massa via Telegram

Sistema interno de automação via bots do Telegram: disparo em massa para contatos individuais, disparo para grupos, moderação automática de grupos (detecção de palavra proibida/link/golpe em imagem, com ban/timeout via painel ou pelo próprio Telegram), rastreamento de cliques, testes A/B, agendamentos recorrentes e um painel de gestão completo.

Multi-bot, multi-workspace, com fila de processamento assíncrona e proteção contra rate-limit do Telegram.

O painel é dividido em duas "vistas" alternáveis pelo botão **Administração/Operações** no topo: **DisparosOps** (disparo pra contatos individuais — Dashboard, Disparos, Sequências, Agendamentos, Listas, Bots, Templates, Links, Histórico) e **DisparosAdm** (disparo e moderação de grupos do Telegram). Além disso, `/moderacao` é uma URL própria com login separado (ver [Moderação de grupos](#moderação-de-grupos)), pra dar acesso só à moderação sem expor o resto do sistema.

---

## Sumário

- [Arquitetura](#arquitetura)
- [Desenvolvimento local](#desenvolvimento-local)
- [Fluxo de um disparo, ponta a ponta](#fluxo-de-um-disparo-ponta-a-ponta)
- [Funcionalidades](#funcionalidades)
  - [Disparos](#disparos)
  - [Sequências](#sequências)
  - [Agendamentos](#agendamentos)
  - [Teste A/B](#teste-ab)
  - [Rastreamento de cliques](#rastreamento-de-cliques)
  - [Listas](#listas)
  - [Templates](#templates)
  - [Links](#links)
  - [Bots](#bots)
  - [Contatos e reengajamento](#contatos-e-reengajamento)
  - [Grupos (disparo)](#grupos-disparo)
  - [Moderação de grupos](#moderação-de-grupos)
  - [Compliance publicitário (apostas)](#compliance-publicitário-apostas)
  - [Dashboard](#dashboard)
  - [Histórico de ações](#histórico-de-ações)
  - [Configurações](#configurações)
  - [DeskPet](#deskpet)
- [Stack técnica](#stack-técnica)
- [Estrutura do repositório](#estrutura-do-repositório)
- [Onde mexer para tarefas comuns](#onde-mexer-para-tarefas-comuns)
- [Testes](#testes)
- [Variáveis de ambiente](#variáveis-de-ambiente)
- [Deploy](#deploy)
- [Runbooks](#runbooks)
- [Limitações conhecidas](#limitações-conhecidas)

---

## Arquitetura

```
┌─────────────┐      ┌──────────────┐      ┌───────────────┐
│  Frontend    │─────▶│   API        │─────▶│   Supabase    │
│  React/Vite  │      │   Express    │      │   (Postgres)  │
└─────────────┘      └──────┬───────┘      └───────────────┘
                             │
                             ▼
                      ┌──────────────┐      ┌───────────────┐
                      │    Redis     │◀────▶│  Worker(s)    │
                      │   (BullMQ)   │      │  BullMQ+Telegram│
                      └──────────────┘      └───────────────┘
```

- **API** (`api/server.js`) — Express. Autenticação por senha única (mais uma senha separada e opcional só pra moderação, ver [Moderação de grupos](#moderação-de-grupos)), todas as rotas de CRUD, enfileiramento de campanhas, rastreamento de cliques, webhook do bot de moderação.
- **Worker** (`worker/worker.js`) — processa a fila BullMQ, envia mensagens via API do Telegram, aplica rate-limit adaptativo (AIMD) por bot, roda os crons (agendamentos, purge, testes A/B).
- **Banco** — Supabase (Postgres). Todas as tabelas prefixadas `dops_*`.
- **Fila** — Redis + BullMQ. Também usado para locks de bot, contadores em tempo real, cache de rate-limit e o estado efêmero dos blocos de alerta de moderação (ver abaixo).
- **Deploy** — EasyPanel. API e workers são serviços separados; múltiplos workers escalam a concorrência, mas só **um** deve rodar com `CRON_ENABLED=true`.

Disparo pra grupos do Telegram (`shared/groupSend.js`) e moderação de grupos (`shared/moderation.js`) são módulos deliberadamente isolados desse pipeline principal — não usam BullMQ, trava de bot nem o rate-limit compartilhado com campanhas, porque o volume e a natureza são diferentes (grupos cadastrados, não uma base de leads).

### Trava de bot (bot lock)

Cada bot só pode ter **uma campanha ativa por vez** — uma trava no Redis (`dispops:bot-lock:<token>`) impede que duas campanhas disparem simultaneamente pelo mesmo token, evitando rate-limit cruzado no Telegram. A trava é liberada automaticamente quando a campanha termina, ou manualmente via Configurações → Bots em caso de trava presa.

### Rate-limit adaptativo

Cada bot tem uma velocidade de envio (msg/s) que se ajusta sozinha: sobe aos poucos enquanto os envios são bem-sucedidos, e recua imediatamente ao detectar erro 429 do Telegram (too many requests). O estado do rate é compartilhado por token de bot, não por campanha.

---

## Desenvolvimento local

**Requisitos**: Node 20.x, um Redis acessível e um projeto Supabase. O sistema não tem modo offline — ele conversa com Redis e Supabase de verdade, inclusive em desenvolvimento.

```bash
# 1. Dependências (raiz e frontend são dois package.json separados)
npm install
cd frontend && npm install && cd ..

# 2. Variáveis de ambiente
cp env.example .env
# edite o .env com as credenciais reais

# 3. Subir a API
node --env-file=.env api/server.js

# 4. Em outro terminal, subir um worker
node --env-file=.env worker/worker.js
```

O projeto **não usa a biblioteca `dotenv`** — quem carrega o `.env` é a flag nativa `--env-file` do Node 20+. Em produção as variáveis vêm do painel do EasyPanel, então lá não existe arquivo `.env`.

### Rodando o frontend

O `frontend/src/lib/api.js` chama rotas relativas (`/api/...`) e o Vite **não tem proxy configurado**, então rodar `npm run dev` dentro de `frontend/` sozinho não alcança a API. Duas saídas:

- **Simples, sem hot reload**: `cd frontend && npm run build`. O Express serve `frontend/dist` como estático, então basta abrir a porta da API (3000 por padrão) e rodar o build de novo a cada alteração.
- **Com hot reload**: adicione um bloco `server.proxy` no `frontend/vite.config.mjs` apontando `/api` para `http://localhost:3000` e use `npm run dev`.

### Cuidado com o CRON em desenvolvimento

Um worker com `CRON_ENABLED=true` apontando para o banco de produção **vai disparar os agendamentos de verdade**, para leads de verdade. Em desenvolvimento, use `CRON_ENABLED=false` ou um projeto Supabase separado.

---

## Fluxo de um disparo, ponta a ponta

O caminho completo entre clicar em "Disparar" e a mensagem chegar no Telegram. Útil pra saber onde colocar o `console.log` quando algo não acontece:

1. **Frontend** (`frontend/src/pages/Campaigns.jsx`) monta um `FormData` com mensagem, botões, arquivo e origem dos leads, e chama `api.createCampaign()`.
2. **API** (`api/server.js`, seção `── Disparo imediato`) valida o payload e checa a [trava de bot](#trava-de-bot-bot-lock) no Redis, recusando se já houver campanha ativa naquele token.
3. **API** resolve os leads conforme a origem escolhida (lista salva, contatos, CSV ou planilha), grava a campanha em `dops_campaigns` através de `shared/supabase.js` e enfileira **um job por lead** no BullMQ, em lotes de 10 mil por chamada (`queue.addBulk`).
4. **Worker** (`worker/worker.js`, seção `── Worker principal`) consome a fila, monta o `reply_markup` dos botões e envia pelo `node-telegram-bot-api`.
5. **Rate-limit adaptativo** (seção `── AIMD`) ajusta a velocidade por token conforme o Telegram responde. Erro 429 faz recuar na hora.
6. **Contadores** de enviado/falhou são gravados no Redis a cada mensagem (seção `── Contadores`). É de lá que o painel lê o progresso ao vivo, via SSE em `/api/campaigns/:id/events`.
7. **Fim da campanha** (seção `── Log/finalização fim de campanha`): o worker consolida os números no Postgres, libera a trava do bot e, se a campanha veio de uma série recorrente, dispara a criação da próxima ocorrência.

Quando alguma dessas etapas trava, o [runbook de incidentes](docs/runbook-infra-incidentes.md) lista os sintomas que já apareceram em produção e o que cada um significa.

---

## Funcionalidades

### Disparos

Envio imediato de mensagem (texto, foto, vídeo, áudio, documento, vídeo circular ou voz) para uma base de leads.

- **Fontes de leads**: Lista salva, Contatos (workspace do Supabase, filtrável por status), CSV avulso ou Planilha Google (legado, em desuso).
- **Editor de mensagem WYSIWYG** — formatação visual real (negrito, itálico, sublinhado, tachado, código), sem mostrar tags HTML cruas. Por trás, guarda e envia HTML puro do Telegram (`<b>`, `<i>`, `<u>`, `<s>`, `<code>`).
- **Botões inline** — até 3 por mensagem, tipo URL ou `start` (deep-link).
- **Validação em tempo real** — bot, mensagem, arquivo e lista são validados enquanto a pessoa preenche, com o botão de disparo desabilitado até tudo estar correto. Contador de caracteres mostra o limite real do Telegram (4096 texto / 1024 legenda) e avisa se estourar.
- **Aviso de saída sem salvar** — alerta do navegador se a aba for fechada com um rascunho de mensagem/botão não enviado.
- **Reengajamento de bloqueados** — atalho de um clique pra montar um disparo só para contatos com status `bloqueado`, restaurando o status anterior automaticamente em quem responder com sucesso.
- **Histórico** com busca por bot/status e filtro de período, ações de reusar campanha e ver prévia da mensagem enviada.

### Sequências

Campanha de múltiplas etapas com atraso configurável entre cada uma (ex: passo 1 agora, passo 2 em 24h). Todas as etapas de todos os leads são enfileiradas de uma vez, com o worker disparando cada uma na hora certa.

### Agendamentos

Disparo programado para uma data/hora específica, com suporte a recorrência diária ou semanal (por dias da semana).

- **Aviso de conflito** — ao criar/editar um agendamento, o sistema estima a duração de outros agendamentos do mesmo bot (`leads ÷ velocidade`) e avisa se as janelas de execução se sobrepõem, evitando que um agendamento falhe por encontrar o bot ocupado.
- **Calendário visual**, edição de nome/mensagem/botões pós-criação, pular uma ocorrência específica de uma série recorrente sem cancelar a série toda.
- **Continuar ou não a série ao cancelar um disparo em andamento** — cancelar a execução de uma ocorrência recorrente pergunta se a série deve continuar gerando a próxima ocorrência normalmente (padrão) ou parar de vez, sem precisar de uma segunda ação pra decidir isso depois.
- **Saúde dos agendamentos** — aba dedicada que classifica cada série recorrente como `ativa`, `parada` (deveria ter gerado a próxima ocorrência e não gerou — sinal de falha real), `cancelada` ou `encerrada` (fim de recorrência natural), com religar/descartar em lote. Um toast avisa proativamente quando uma série aparece parada, mas só depois de duas checagens consecutivas do polling — evita alarme falso durante o respiro normal entre uma ocorrência terminar e a próxima ser criada.

### Teste A/B

Testa 2 a 6 variantes de copy na mesma base de contatos, uma de cada vez.

- A base é embaralhada e dividida igualmente entre as variantes.
- As variantes rodam **sequencialmente** (a B só começa quando a A termina) — decisão de design que evita qualquer mudança na trava de bot ou no rate-limit, mantendo o mecanismo de disparo idêntico ao de uma campanha comum.
- Resultado comparado lado a lado: enviados, cliques, taxa de clique por variante, com a vencedora destacada.

### Rastreamento de cliques

Rastreamento opcional (por campanha) de cliques em botões tipo URL, via um redirecionador próprio (`/r/:campaignId/:contactId`) que registra o clique e encaminha para o destino real — invisível para quem clica.

- **Total vs. únicos** — cada clique é contado, mas o sistema também calcula quantos contatos distintos clicaram pelo menos uma vez (a mesma pessoa clicando 3x conta 3 no total, 1 no único).
- **Quebra por botão** — modal mostrando quantos cliques cada botão da mensagem recebeu.
- **Criar lista a partir de cliques** — transforma quem clicou em uma Lista pronta para reengajamento, direto do modal de detalhamento.
- Disponível em Disparos, Sequências, Agendamentos e Testes A/B.
- **Links assinados** — cada link de rastreamento é assinado com HMAC (usando o `INTERNAL_KEY` compartilhado entre worker e API), impedindo que a rota de redirect seja usada como um redirecionador aberto para qualquer URL arbitrária. Links já enviados antes dessa assinatura existir continuam funcionando normalmente.
- **Domínio por bot** — cada bot pode ter seu próprio domínio de rastreamento (`tracking_domain`, configurável em Bots), útil para quem tem vários bots e não quer que o domínio do link deixe transparecer relação entre eles. Sem um domínio próprio configurado, cai no `PUBLIC_BASE_URL` global.

### Listas

Bases de leads persistidas via upload de CSV, reutilizáveis em qualquer disparo/agendamento. Suporta preview paginado dos leads e vínculo opcional a um bot.

### Templates

Mensagens (com mídia e botões) salvas para reuso rápido em qualquer tela de disparo, sem precisar redigitar.

### Links

URLs prontas (com UTM/btag) salvas para reuso nos botões inline, cada uma opcionalmente vinculada a um bot específico ou marcada como global (aparece para qualquer bot).

- Em todo editor de botão do sistema (Disparos, Testes A/B, Agendamentos, Templates, Sequências), o campo de URL vira automaticamente um seletor com os links salvos do bot selecionado (+ os globais), com opção de digitar manualmente quando preferir ou quando não há nenhum link salvo.
- Totalmente editáveis (nome, URL, bot vinculado) e excluíveis a qualquer momento, sem afetar botões já configurados que usam aquela URL.

### Bots

Cadastro de tokens de bot do Telegram, com:
- Vínculo a um `workspace_id` do Supabase (necessário para disparar usando a fonte "Contatos").
- Cor de identificação visual — usada de forma consistente em todo o sistema (calendário de agendamentos, badges em Links/Templates, prévia de mensagem, histórico de campanhas e de agendamentos). Bots sem cor customizada caem numa paleta determinística por id.
- Domínio próprio de rastreamento de cliques (ver [Rastreamento de cliques](#rastreamento-de-cliques)).
- Liberação manual de trava presa em caso de emergência.

### Contatos e reengajamento

Endpoints públicos (autenticados por `INTERNAL_KEY`) para sistemas externos (CRM, n8n, o próprio bot) atualizarem a base de contatos em tempo real:
- `POST /api/contacts/upsert` — insere/atualiza contatos em lote.
- `PATCH /api/contacts/status` — atualiza o status de um contato específico.

Contatos que bloqueiam o bot durante um disparo são automaticamente marcados como `bloqueado`; ao receberem uma campanha de reengajamento com sucesso, voltam ao status anterior (`previous_status`).

### Grupos (disparo)

Disparo de mensagem (texto/foto/vídeo/documento, com botões) direto para grupos do Telegram cadastrados — feature isolada do disparo pra contatos individuais: fila própria, sem BullMQ, sem trava de bot compartilhada, sem contadores de rate-limit (o volume aqui é o número de grupos cadastrados, não uma base de leads).

- **Agendamento e recorrência** — mesma lógica de diário/semanal dos Agendamentos individuais, com calendário visual próprio.
- **Cancelar série** — para uma série recorrente de disparo em grupo sem afetar os disparos já enviados.
- **Histórico** por grupo/bot.
- Acessível na vista **DisparosAdm** (botão "Administração" no topo), aba "Grupos cadastrados"/"Novo disparo"/"Calendário".

### Moderação de grupos

Bot de moderação próprio (token e webhook separados dos bots de disparo) que monitora mensagens em grupos cadastrados e alerta em privado quando encontra algo suspeito, com ação de banir/silenciar/dispensar direto pelo painel ou pelos botões da própria notificação no Telegram.

- **Detecção por palavra** — lista de palavras banidas por grupo, com tolerância a erro de digitação (distância de Levenshtein) proporcional ao tamanho da palavra, e exigência de correspondência de palavra inteira (não confunde "cão" com "aplicação"). Uma segunda lista (`auto_delete_words`) marca quais dessas palavras, além de gerar alerta, também apagam a mensagem automaticamente do grupo.
- **Detecção por link** — qualquer link (usando as `entities` que o próprio Telegram já identifica na mensagem, não regex própria) pode ser configurado para exclusão automática, independente de lista de palavra.
- **Detecção em imagem (OCR)** — fotos enviadas no grupo passam por OCR (Tesseract, português) antes de checar contra a lista de palavras — um golpe "printado" como imagem não escapa da moderação só porque não é texto puro. A foto de verdade é anexada ao alerta (não só o texto extraído), pra melhor decisão visual de quem está moderando.
- **Um só bloco de alerta por pessoa** — em vez de uma notificação nova a cada mensagem detectada, todas as ocorrências pendentes da mesma pessoa no mesmo grupo ficam agregadas num único bloco, que o bot vai **editando** conforme chegam novas ocorrências (só manda mensagem nova quando editar não é mais possível — bloco expirado, mensagem apagada por fora, ou trocou de tipo foto↔texto).
- **Ações com confirmação** — banir e dispensar pedem confirmação de um clique antes de executar (evita clique acidental); silenciar pede a duração, que já funciona como confirmação. As mesmas três ações (banir/silenciar/dispensar) existem tanto no painel web quanto nos botões da notificação do Telegram, sempre pelo mesmo caminho de código.
- **Banimento apaga a mensagem e explica o motivo** — banir alguém remove do grupo toda mensagem pendente dela que ainda não tinha sido apagada automaticamente, e a notificação mostra o texto de verdade da mensagem que motivou a ação (não só a palavra que bateu) — importante porque, uma vez apagada, não sobraria outro jeito de ver o que foi escrito.
- **Reconhece ação feita direto no Telegram** — se um admin banir/silenciar alguém pelo app nativo (fora do painel), o sistema detecta pelo update `chat_member` do Telegram e notifica igual, deixando claro que a ação não passou pelo bot; resolve também qualquer alerta pendente dessa pessoa, se houver.
- **Admin e dono do grupo nunca são alvo** de nenhuma detecção, e mensagens de posts anônimos "como o grupo" (recurso de admin) também são isentas.
- **Histórico** com abas de todas as detecções, apagadas automaticamente, banidos e silenciados — com purga automática de alertas resolvidos após 30 dias.
- **Acesso restrito por senha separada** (`MOD_ADMIN_PASSWORD`) — a URL `/moderacao` dá acesso só a essa moderação, sem nenhuma rota de Disparos/Agendamentos/Campanhas visível nem acessível por essa sessão (o backend recusa no servidor, não só esconde na interface).

### Compliance publicitário (apostas)

Checagem automática (não bloqueante) da conformidade de toda mensagem/legenda enviada com a Portaria SPA/MF sobre publicidade de apostas em vigor: confirma a presença de uma das três advertências obrigatórias do Ministério da Fazenda e avisa sobre termos sensíveis, sem impedir o envio — a decisão final continua sendo de quem opera. Roda no mesmo ponto onde o HTML da mensagem já é validado, tanto para disparo a contatos quanto a grupos.

### Dashboard

Visão geral do dia: enviados, falhas, taxa de sucesso, campanhas e agendamentos ativos. Tabela de "Saúde por workspace" com taxa de sucesso dos envios recentes e % da base já bloqueada — duas métricas independentes, com tooltip explicando a diferença.

### Histórico de ações

Feed cronológico de quem criou, pausou ou cancelou cada campanha, agendamento ou template — agrupado por dia, com cor consistente por pessoa (mesmo hash usado na paleta de bots) e filtros por entidade (campanha/agendamento/template) e por tipo de ação. Depende de cada pessoa ter preenchido o próprio nome em Configurações; sem isso, a ação não fica atribuída a ninguém.

### Configurações

Preferências salvas no navegador (`localStorage`, por dispositivo, não sincronizado entre contas):
- DeskPet (ligado/desligado, frequência de eventos, dificuldade do pingue-pongue)
- Sons do sistema, prévia de vídeo, notificações do navegador
- Confirmar antes de cancelar disparo, velocidade padrão de envio
- Auto-atualização (liga/desliga + intervalo) do Dashboard e das telas de histórico
- Densidade das tabelas (confortável/compacta)

### DeskPet

Bichinho decorativo que anda pela tela, puramente cosmético — mas com bastante física:
- Anda pelas 4 bordas da tela, sobe paredes e teto.
- Acessórios (boné, óculos, gravata, coroa, fone, mochila, itens sazonais) e veículos (skate, bike, patinete, carrinho, jetpack) trocam aleatoriamente. Acessórios de marco (medalha, troféu) desbloqueiam por volume total de envios.
- Dorme raramente; só acorda ao toque.
- Pode ser arrastado e **arremessado** — a força do gesto define a velocidade, com física de quique realista nas paredes/chão/teto.
- Sobe pelas paredes ocasionalmente "de homem-aranha", balançando com teia.

**Minigames** (duplo clique nele abre o menu de seleção):
- **Ping-pong** — ele vira a raquete de cima, seu mouse vira a raquete de baixo. Bolinha acelera a cada rebatida sem teto de velocidade. Dificuldade configurável em Configurações.
- **Esquiva** — foge de obstáculos que caem, seguindo o mouse.
- **Corrida de reação** — clica em alvos que encolhem e fecham cada vez mais rápido, com combo.
- **Sinuca** — mesa nas cores do sistema (moldura preta, bordas azuis), mira tipo estilingue com feedback visual de força (verde→amarelo→vermelho). Bolas verdes (você) e azuis (DeskPet), sem numeração — quem afunda mais das suas bolas vence. O DeskPet caminha fisicamente até a bola branca antes de cada tacada dele.

Cada minigame tem recorde salvo localmente e placar por operador (preenchido em Configurações), incluindo um **placar geral** que combina a colocação em todos os jogos. Acessível pelo troféu no painel do DeskPet (conquistas + placares).

---

## Outras funcionalidades de interface

- **Command palette** (`Ctrl+K` / `Cmd+K`) — busca rápida entre as páginas do sistema.
- **Central de notificações** — sininho no topo guardando as últimas notificações da sessão (toasts que já apareceram e sumiram), com contador de não lidas.
- **Exclusão com desfazer** — Bots, Listas, Templates e Links não excluem na hora: o item some da tela e uma barra no rodapé permite desfazer em até 5 segundos antes da exclusão real no servidor.
- **Números animados** — contadores do Dashboard e de campanhas ativas contam subindo/descendo e piscam sutilmente quando o valor muda ao vivo.
- **Modais não fecham ao clicar fora** — evita perder um formulário preenchido por acidente; fechar sempre é feito pelo X ou "Cancelar".
- **Prévia de mensagem com botões clicáveis** — em todo lugar que mostra a prévia de uma mensagem (formulário, agendamentos, sequências, histórico), os botões inline são links de verdade: URL abre direto, START monta o deep-link do bot — dá para testar o comportamento real antes (ou depois) de disparar.

---

## Stack técnica

| Camada       | Tecnologia                                      |
|--------------|--------------------------------------------------|
| Frontend     | React 18 + Vite, sem roteador (navegação por estado) |
| Backend      | Node.js + Express                                |
| Fila         | BullMQ (Redis)                                   |
| Banco        | Supabase (Postgres)                              |
| OCR          | Tesseract (`tesseract-ocr` + pacote de idioma `por`), via CLI    |
| Deploy       | EasyPanel (Docker via Nixpacks)                  |
| Telegram     | `node-telegram-bot-api`                          |

## Estrutura do repositório

```
api/            → servidor Express (rotas, autenticação, orquestração, webhook de moderação)
  routes/       → routers isolados (templates, links, e os minigames: pingpong, dodge, osu, sinuca)
worker/         → processador da fila BullMQ, crons, integração Telegram
shared/         → módulos compartilhados entre api e worker
  supabase.js   → acesso ao banco (todas as queries)
  redis.js      → conexão Redis, locks de bot
  moderation.js → detecção de palavra/link/OCR e ações de banir/silenciar de grupos
  groupSend.js  → envio de mensagem pra grupos do Telegram (isolado do pipeline de campanhas)
  betCompliance.js → checagem da advertência obrigatória em publicidade de apostas
  log.js, security.js, htmlValidator.js
frontend/       → aplicação React/Vite
  src/pages/    → uma página por área do sistema
    Groups.jsx  → disparo pra grupos E moderação (vista "DisparosAdm", abas internas)
    ModerationOnly.jsx → tela de login/painel isolada da rota /moderacao
  src/components/ → componentes reutilizáveis (MessageEditor, DeskPet, SinucaGame, LinkUrlInput, CommandPalette, NotificationCenter...)
  src/hooks/    → hooks compartilhados (useToast, useSettings, useUndoableDelete, useScheduleHealth, useCampaignStatusStream...)
  src/lib/      → utilitários (api.js — wrapper de fetch, botColor.js, htmlValidator.js, betCompliance.js, sound.js)
db/             → schema versionado do banco
  schema.sql    → retrato completo do estado atual (roda num banco vazio)
  migrations/   → uma alteração por arquivo, em ordem de aplicação
tests/          → suíte automatizada (vitest), ver [Testes](#testes)
docs/           → runbooks de incidente, ver [Runbooks](#runbooks)
```

## Onde mexer para tarefas comuns

Receitas para as alterações mais frequentes, na ordem em que os arquivos devem ser tocados.

### Adicionar um campo novo a uma campanha

1. **Banco**: criar a coluna em `dops_campaigns` e registrar a migration (ver [Alterar o schema do banco](#alterar-o-schema-do-banco) abaixo).
2. `shared/supabase.js`, seção `── Campanhas` — incluir o campo no insert e nos `select` que o retornam.
3. `api/server.js`, seção `── Disparo imediato` — ler o campo de `req.body` e repassar.
4. `frontend/src/pages/Campaigns.jsx` — o controle no formulário.
5. `worker/worker.js` — só se o campo mudar alguma coisa no envio.

### Criar uma rota nova na API

Rotas simples vão direto em `api/server.js`, na seção temática correspondente. Conjuntos maiores viram um router isolado em `api/routes/` (veja `templates.js` como modelo, incluindo o padrão de fábrica que recebe `{ db, log, requireAuth }` por injeção).

Sempre: proteger com `requireAuth`, responder no formato `{ ok: true, ... }` / `{ ok: false, error }`, e adicionar o método correspondente em `frontend/src/lib/api.js`.

### Adicionar uma página nova no frontend

1. Criar `frontend/src/pages/MinhaPagina.jsx` exportando um componente nomeado.
2. `frontend/src/App.jsx` — importar com `lazy()` junto das outras páginas.
3. `frontend/src/App.jsx` — adicionar uma entrada `{ id, label, icon }` no array `PAGES`.
4. `frontend/src/App.jsx` — adicionar a linha de render dentro do `<Suspense>`.
5. `frontend/src/lib/api.js` — os métodos de API que a página consumir.

### Mudar uma regra de moderação

1. `shared/moderation.js` — a lógica de detecção (palavra, link, OCR) e as ações de banir/silenciar.
2. `api/server.js`, seção `── Moderação de grupos` — o handler do webhook e as rotas do painel.
3. `frontend/src/pages/Groups.jsx` — a interface (a aba de moderação vive dentro dessa página).
4. `tests/moderation.test.js` — é a área com melhor cobertura de teste do projeto, aproveite.

### Alterar o schema do banco

O schema é versionado em [`db/`](db/README.md): `db/schema.sql` é o retrato
completo do estado atual e `db/migrations/` guarda uma alteração por arquivo.

O fluxo para mudar alguma coisa:

1. Escreva a alteração em `db/migrations/NNNN_descricao.sql`.
2. Aplique no Supabase pelo SQL Editor (é lá que o banco de produção vive; a aplicação continua sendo manual).
3. Reflita a mudança no `db/schema.sql`, ou regenere ele com a query que está em [`db/README.md`](db/README.md).
4. Suba código e migration no mesmo PR.

**Aplique no banco antes de subir o código que depende da coluna nova.** Enquanto os dois estiverem fora de sincronia, `shared/supabase.js` trata o erro `42703` (coluna inexistente) em vários pontos, degradando a consulta em vez de derrubar a tela — mas isso é rede de segurança, não o caminho normal.

---

## Testes

18 arquivos de teste em `tests/`, rodando com [vitest](https://vitest.dev).

```bash
npm test              # roda a suíte inteira
npx vitest run tests/moderation.test.js   # um arquivo só
npx vitest            # modo watch
```

Os testes não tocam Supabase, Redis nem Telegram de verdade: `tests/setup.js` injeta variáveis de ambiente falsas só para o `api/server.js` conseguir subir, e cada teste mocka os módulos externos que precisa. Por isso a suíte roda numa máquina limpa, sem `.env` nenhum.

Cobertura concentrada nas áreas de regra de negócio mais delicada: moderação (`moderation.test.js`), recorrência de agendamentos (`recurrence.test.js`, `schedule-recovery.test.js`), compliance (`betCompliance.test.js`) e segurança (`security.test.js`). As telas do frontend não têm teste automatizado.

Ao corrigir um bug de comportamento, o padrão do projeto é adicionar o caso em `tests/` junto com a correção — vários testes existentes nasceram de incidentes reais e estão comentados explicando qual bug eles travam.

---

## Variáveis de ambiente

Ver `env.example` na raiz do repositório para a lista completa e comentada. Principais grupos:

- **Auth**: `ADMIN_PASSWORD`, `INTERNAL_KEY`, `MOD_ADMIN_PASSWORD` (opcional — sem ela, o login separado de moderação em `/moderacao` fica indisponível)
- **Redis**: `REDIS_HOST`, `REDIS_PORT`, `REDIS_PASSWORD`
- **Supabase**: `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`
- **Worker**: `WORKER_NAME`, `WORKER_CONCURRENCY`, `CRON_ENABLED` (só `true` em **um** worker), `CRON_INTERVAL_MS`
- **Rastreamento de cliques**: `PUBLIC_BASE_URL` (URL pública da API — sem ela, o rastreamento fica automaticamente desligado, sem quebrar nada)

## Deploy

1. Garantir que o schema do Supabase está atualizado: aplicar as migrations de [`db/migrations/`](db/README.md) que ainda não foram para produção, **antes** de subir o código que depende delas. Para um ambiente do zero, rodar `db/schema.sql` num banco vazio.
2. Configurar as variáveis de ambiente na API e em **todos** os workers.
3. Subir a API e pelo menos um worker com `CRON_ENABLED=true`. Workers adicionais (escala) sobem com `CRON_ENABLED=false`.
4. Build do frontend acontece automaticamente no build da API (`cd frontend && npm install && npm run build`), servido como estático pelo próprio Express.
5. O `Dockerfile` já instala `tesseract-ocr` + `tesseract-ocr-por` (usados pela detecção de golpe em imagem da moderação de grupos) — se por algum motivo o binário não estiver disponível no ambiente de deploy, a moderação continua funcionando normalmente, só a checagem de OCR fica desativada silenciosamente.

## Runbooks

Quando algo quebra em produção, comece por aqui antes de sair debugando. Os dois documentos registram sintomas que já aconteceram de verdade, com a causa e a correção de cada um:

- **[docs/runbook-agendamentos.md](docs/runbook-agendamentos.md)** — séries recorrentes que somem, aparecem "paradas" na aba Saúde ou deixam de gerar a próxima ocorrência. Inclui as mensagens de log exatas de cada caso e as ferramentas de recuperação manual.
- **[docs/runbook-infra-incidentes.md](docs/runbook-infra-incidentes.md)** — trava de bot presa no Redis, erros de autenticação vindos do próprio Supabase, o fato de o banco ser compartilhado com outro sistema, e onde olhar performance no painel do Supabase.
- **[docs/apagar-disparos.md](docs/apagar-disparos.md)** — tudo o que faz o botão "Apagar mensagens" funcionar (tabela, worker, rotas, front, chaves do Redis e armadilhas), pra manter ou portar o recurso.
- **[docs/capacidade.md](docs/capacidade.md)** — auditoria de capacidade: o que estoura primeiro conforme o uso cresce, em que volume, e o que monitorar. Leitura obrigatória antes de aumentar volume de disparo ou tamanho de base.

Vale ler os dois antes de precisar deles. Boa parte do conteúdo é conhecimento que não dá pra deduzir lendo o código.

---

## Limitações conhecidas

- **Upload de mídia** (foto/vídeo/áudio) vai direto do navegador para a API do Telegram — sujeito ao limite de 50MB do Bot API padrão (sem Bot API Server próprio).
- **Sequências** ficam com o bot travado do início da primeira etapa até o fim da última — se os intervalos entre etapas forem longos (dias), o bot fica indisponível para outros disparos nesse período.
- **Configurações** são salvas por navegador/dispositivo, não por conta — o sistema usa uma senha única compartilhada, sem contas de usuário individuais.
