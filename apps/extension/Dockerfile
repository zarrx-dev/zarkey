# Build context is the repo root:
#   docker build -f apps/extension/Dockerfile --build-arg ZARKEY_EXT_VERSION=0.1.0.1 \
#     --build-arg ZARKEY_EXT_COMMIT=$(git rev-parse --short=7 HEAD) -t zarkey-extension:dev .
#
# Builds the extension, then serves it as a signed CRX plus an auto-update
# manifest. The signing key (EXTENSION_KEY_B64) is read at start-up only.
# .git is not in the build context, so the commit comes in as a build argument.

FROM node:24-slim AS build
ARG ZARKEY_EXT_VERSION
ARG ZARKEY_EXT_COMMIT
ENV CI=true \
    ZARKEY_EXT_VERSION=${ZARKEY_EXT_VERSION} \
    ZARKEY_EXT_COMMIT=${ZARKEY_EXT_COMMIT}
RUN corepack enable
WORKDIR /repo
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml .npmrc ./
COPY apps/extension/package.json apps/extension/package.json
COPY packages/protocol/package.json packages/protocol/package.json
RUN --mount=type=cache,target=/root/.local/share/pnpm/store \
    pnpm install --filter @zarkey/extension... --frozen-lockfile --ignore-scripts
COPY packages/protocol packages/protocol
COPY apps/extension apps/extension
# The build writes the third-party licences into the extension.
COPY scripts/licences scripts/licences
RUN pnpm --filter @zarkey/extension run build

FROM node:24-slim
ENV NODE_ENV=production \
    PORT=8080
WORKDIR /app
# CRX packer, installed on its own (not from the workspace).
RUN mkdir -p /opt/packer \
 && cd /opt/packer \
 && npm init -y >/dev/null \
 && npm install --save-exact --no-audit --no-fund crx3@2.0.0
ENV NODE_PATH=/opt/packer/node_modules
COPY --from=build /repo/apps/extension/.output/chrome-mv3 ./extension
COPY apps/extension/deploy/serve.mjs ./serve.mjs
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "serve.mjs"]
