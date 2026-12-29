# Build context is the repo root:
#   docker build -f apps/relay/Dockerfile -t zarkey-relay:dev .
#
# The relay is bundled with esbuild into one file, so the runtime image needs no
# node_modules and no TypeScript loader (Node's type stripping does not run on
# .ts files that sit inside node_modules, which is where a deployed workspace
# package would land).

FROM node:24-slim AS build
ENV CI=true
RUN corepack enable
WORKDIR /repo
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml .npmrc ./
COPY apps/relay/package.json apps/relay/package.json
COPY packages/protocol/package.json packages/protocol/package.json
RUN --mount=type=cache,target=/root/.local/share/pnpm/store \
    pnpm install --filter @zarkey/relay... --frozen-lockfile
COPY packages/protocol packages/protocol
COPY apps/relay apps/relay
# The build writes the third-party licences next to the bundle.
COPY scripts/licences scripts/licences
RUN pnpm --filter @zarkey/relay run build

FROM node:24-slim
ENV NODE_ENV=production \
    PORT=8787 \
    DB_PATH=/data/relay.db
RUN mkdir -p /data && chown node:node /data
WORKDIR /app
COPY --from=build /repo/apps/relay/dist/main.mjs ./main.mjs
COPY --from=build /repo/apps/relay/dist/THIRD-PARTY-LICENCES.txt ./THIRD-PARTY-LICENCES.txt
USER node
VOLUME ["/data"]
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8787)+'/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "--disable-warning=ExperimentalWarning", "main.mjs"]
