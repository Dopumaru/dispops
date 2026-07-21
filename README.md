# DispOps — Plataforma de Disparos em Massa via Telegram

Sistema interno de automação e disparo em massa via bots do Telegram, com IA para geração de copy, rastreamento de cliques, testes A/B, agendamentos recorrentes e um painel de gestão completo.

Multi-bot, multi-workspace, com fila de processamento assíncrona e proteção contra rate-limit do Telegram.

---

## Sumário

- [Arquitetura](#arquitetura)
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
  - [Dashboard](#dashboard)
  - [Histórico de ações](#histórico-de-ações)
  - [IA de copy](#ia-de-copy)
  - [Configurações](#configurações)
  - [DeskPet](#deskpet)
- [Stack técnica](#stack-técnica)
- [Estrutura do repositório](#estrutura-do-repositório)
- [Variáveis de ambiente](#variáveis-de-ambiente)
- [Deploy](#deploy)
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

- **API** (`api/server.js`) — Express. Autenticação por senha única, todas as rotas de CRUD, enfileiramento de campanhas, geração de IA, rastreamento de cliques.
- **Worker** (`worker/worker.js`) — processa a fila BullMQ, envia mensagens via API do Telegram, aplica rate-limit adaptativo (AIMD) por bot, roda os crons (agendamentos, purge, testes A/B).
- **Banco** — Supabase (Postgres). Todas as tabelas prefixadas `dops_*`.
- **Fila** — Redis + BullMQ. Também usado para locks de bot, contadores em tempo real e cache de rate-limit.
- **Deploy** — EasyPanel. API e workers são serviços separados; múltiplos workers escalam a concorrência, mas só **um** deve rodar com `CRON_ENABLED=true`.

### Trava de bot (bot lock)

Cada bot só pode ter **uma campanha ativa por vez** — uma trava no Redis (`dispops:bot-lock:<token>`) impede que duas campanhas disparem simultaneamente pelo mesmo token, evitando rate-limit cruzado no Telegram. A trava é liberada automaticamente quando a campanha termina, ou manualmente via Configurações → Bots em caso de trava presa.

### Rate-limit adaptativo

Cada bot tem uma velocidade de envio (msg/s) que se ajusta sozinha: sobe aos poucos enquanto os envios são bem-sucedidos, e recua imediatamente ao detectar erro 429 do Telegram (too many requests). O estado do rate é compartilhado por token de bot, não por campanha.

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
- Persona e base de conhecimento de IA por bot (ver [IA de copy](#ia-de-copy)).
- Liberação manual de trava presa em caso de emergência.

### Contatos e reengajamento

Endpoints públicos (autenticados por `INTERNAL_KEY`) para sistemas externos (CRM, n8n, o próprio bot) atualizarem a base de contatos em tempo real:
- `POST /api/contacts/upsert` — insere/atualiza contatos em lote.
- `PATCH /api/contacts/status` — atualiza o status de um contato específico.

Contatos que bloqueiam o bot durante um disparo são automaticamente marcados como `bloqueado`; ao receberem uma campanha de reengajamento com sucesso, voltam ao status anterior (`previous_status`).

### Dashboard

Visão geral do dia: enviados, falhas, taxa de sucesso, campanhas e agendamentos ativos. Tabela de "Saúde por workspace" com taxa de sucesso dos envios recentes e % da base já bloqueada — duas métricas independentes, com tooltip explicando a diferença.

### Histórico de ações

Feed cronológico de quem criou, pausou ou cancelou cada campanha, agendamento ou template — agrupado por dia, com cor consistente por pessoa (mesmo hash usado na paleta de bots) e filtros por entidade (campanha/agendamento/template) e por tipo de ação. Depende de cada pessoa ter preenchido o próprio nome em Configurações; sem isso, a ação não fica atribuída a ninguém.

### IA de copy

Geração de mensagem persuasiva via Google Gemini, com fallback automático entre dois provedores:
1. **AI Studio** (`gemini-flash-latest`) — usado primeiro, melhor qualidade observada.
2. **Vertex AI** — fallback quando o AI Studio esgota cota/crédito.

Cada bot pode ter persona, base de conhecimento e limite de parágrafos próprios, usados no prompt da IA. A IA pode sugerir botões automaticamente via blocos `[BUTTON: texto | tipo | valor]` no texto gerado.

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
| IA           | Google Gemini (AI Studio + Vertex AI fallback)   |
| Deploy       | EasyPanel (Docker via Nixpacks)                  |
| Telegram     | `node-telegram-bot-api`                          |

## Estrutura do repositório

```
api/            → servidor Express (rotas, autenticação, orquestração)
worker/         → processador da fila BullMQ, crons, integração Telegram
shared/         → módulos compartilhados entre api e worker (supabase.js, redis.js, log.js)
frontend/       → aplicação React/Vite
  src/pages/    → uma página por área do sistema (Dashboard, Campaigns, Sequences, Scheduled, Bots, Lists, Templates, Links, History, Settings...)
  src/components/ → componentes reutilizáveis (MessageEditor, DeskPet, SinucaGame, LinkUrlInput, CommandPalette, NotificationCenter...)
  src/hooks/    → hooks compartilhados (useToast, useSettings, useUndoableDelete, useBeforeUnloadWarning...)
  src/lib/      → utilitários (api.js — wrapper de fetch, telegramLimits.js, botColor.js...)
```

## Variáveis de ambiente

Ver `env.example` na raiz do repositório para a lista completa e comentada. Principais grupos:

- **Auth**: `ADMIN_PASSWORD`, `INTERNAL_KEY`
- **Redis**: `REDIS_HOST`, `REDIS_PORT`, `REDIS_PASSWORD`
- **Supabase**: `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`
- **IA**: `GEMINI_API_KEY` (AI Studio), `GOOGLE_SERVICE_ACCOUNT_JSON` + `GOOGLE_CLOUD_PROJECT` (Vertex, fallback)
- **Worker**: `WORKER_NAME`, `WORKER_CONCURRENCY`, `CRON_ENABLED` (só `true` em **um** worker), `CRON_INTERVAL_MS`
- **Rastreamento de cliques**: `PUBLIC_BASE_URL` (URL pública da API — sem ela, o rastreamento fica automaticamente desligado, sem quebrar nada)

## Deploy

1. Aplicar as migrations SQL no Supabase (na ordem em que foram criadas).
2. Configurar as variáveis de ambiente na API e em **todos** os workers.
3. Subir a API e pelo menos um worker com `CRON_ENABLED=true`. Workers adicionais (escala) sobem com `CRON_ENABLED=false`.
4. Build do frontend acontece automaticamente no build da API (`cd frontend && npm install && npm run build`), servido como estático pelo próprio Express.

## Limitações conhecidas

- **Upload de mídia** (foto/vídeo/áudio) vai direto do navegador para a API do Telegram — sujeito ao limite de 50MB do Bot API padrão (sem Bot API Server próprio).
- **Sequências** ficam com o bot travado do início da primeira etapa até o fim da última — se os intervalos entre etapas forem longos (dias), o bot fica indisponível para outros disparos nesse período.
- **Configurações** são salvas por navegador/dispositivo, não por conta — o sistema usa uma senha única compartilhada, sem contas de usuário individuais.
