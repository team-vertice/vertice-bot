# syntax=docker/dockerfile:1

# Rádio do Vértice — imagem de produção.
#
# O bot roda os `.ts` direto (o Node 24 apaga os tipos ao carregar), então não
# existe etapa de build: a imagem só precisa das dependências de produção, do
# `ffmpeg` no PATH e do código em `src/`.
#
# A base é Debian (não Alpine) por causa do `ffmpeg` empacotado e para manter
# compatibilidade com binários nativos opcionais; o transporte de voz atual
# (`werift`) e o `opusscript` são JavaScript/WASM e não exigem compilação.

ARG NODE_VERSION=24-bookworm-slim
ARG PNPM_VERSION=11.24.0

# --- dependências -----------------------------------------------------------
FROM node:${NODE_VERSION} AS deps

ARG PNPM_VERSION
RUN npm install --global "pnpm@${PNPM_VERSION}"

WORKDIR /app

# O `pnpm-workspace.yaml` entra porque é dele que saem as exclusões de política
# de release do `@openvertice/bot-sdk`; sem ele o `--frozen-lockfile` reclama.
# O `vendor/` traz o tarball do SDK local: o contexto do Docker não alcança
# `../vertice-bot-sdk`, então o pacote é instalado a partir do repositório.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY vendor ./vendor

# `--prod`: o TypeScript é devDependency e não é usado em runtime (o Node roda
# os `.ts` sozinho). O store em cache deixa reconstruções sem baixar tudo.
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile --prod

# --- imagem final -----------------------------------------------------------
FROM node:${NODE_VERSION} AS runtime

# O `ffmpeg` decodifica o áudio do YouTube em PCM 48 kHz mono. Sem ele o bot
# entra na sala e não sai som nenhum (`spawn ffmpeg ENOENT` no log).
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app

ENV NODE_ENV=production

COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY src ./src

# O `.env` não entra na imagem: o compose passa as variáveis (env_file). O
# `env.ts` só lê o arquivo se ele existir, então aqui não há o que carregar.
USER node

# O bot não abre porta: ele é cliente do gateway e da voz do Vértice. Por isso
# não há `EXPOSE` nem healthcheck HTTP — `docker compose logs -f` é o painel.
CMD ["node", "./src/radio.ts"]
