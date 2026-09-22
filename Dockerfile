# Build direto em vez de Nixpacks — o Nixpacks (v1.41.0, usado pela EasyPanel)
# vinha falhando com "undefined variable 'npm-9_x'" no passo de detecção de
# Node/npm (não relacionado a nenhuma dependência deste projeto: o próprio
# nixpkgs que o Nixpacks resolve não tem mais esse pacote com esse nome).
# Este Dockerfile usa a imagem oficial do Node, que já traz um npm compatível
# embutido, então esse problema simplesmente não existe aqui.
FROM node:20-slim

# tesseract-ocr: usado pela moderação de grupos pra ler texto proibido dentro
# de imagens (ver shared/moderation.js). Se faltar, o OCR só não roda — o
# resto do sistema continua funcionando normalmente.
RUN apt-get update \
  && apt-get install -y --no-install-recommends tesseract-ocr tesseract-ocr-por \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY frontend/package.json frontend/package-lock.json ./frontend/
RUN cd frontend && npm install

COPY . .

# EasyPanel já passa esse build-arg (visto no log de deploy) — repassa pro
# processo de build do frontend, que embute no rodapé da sidebar (ver
# frontend/vite.config.mjs). A imagem final não leva .git (propositalmente
# fora do contexto via .dockerignore), então sem isso o build cairia no
# fallback 'dev' em vez de mostrar o commit de verdade.
ARG GIT_SHA
ENV GIT_SHA=$GIT_SHA
RUN cd frontend && npm run build

ENV NODE_ENV=production
EXPOSE 3000

# Qual processo cada serviço roda é escolhido pela env APP_ENTRY, NÃO por um
# "comando de início" — porque no modo Dockerfile do EasyPanel esse campo não
# existe (ele só aparece no Nixpacks). A API não precisa setar nada: o default
# é api/server.js. Os serviços de worker (dispops-worker, -2, -3) definem
# APP_ENTRY=worker/worker.js na aba Ambiente. Sem essa env, o serviço sobe como
# API — então worker novo tem que setá-la, senão roda o processo errado calado.
# O `exec` garante que o SIGTERM chegue ao node (shutdown gracioso do BullMQ).
CMD ["sh", "-c", "exec node ${APP_ENTRY:-api/server.js}"]
