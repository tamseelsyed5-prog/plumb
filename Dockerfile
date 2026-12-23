# The web app and its API in one image. See docs/deployment.md.

FROM node:22-alpine AS base
WORKDIR /app
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
# Only what decides which packages are installed, so that a change in the code does not install them again.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .pnpmfile.cjs ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY packages/access/package.json packages/access/
COPY packages/core/package.json packages/core/
COPY packages/feeds/package.json packages/feeds/

FROM base AS web
RUN pnpm install --frozen-lockfile --filter @plumb/web...
COPY . .
RUN pnpm build

FROM base AS server
RUN pnpm install --frozen-lockfile --prod --filter @plumb/server...

# Node runs the TypeScript sources as they are, but not from inside node_modules. That is why the image keeps the
# layout of the workspace, where the packages are linked rather than copied.
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production DATA_DIR=/data
COPY LICENSE NOTICE ./
COPY --from=server /app ./
COPY packages packages
COPY apps/server apps/server
COPY --from=web /app/apps/web/dist apps/web/dist
RUN mkdir /data && chown node:node /data
VOLUME /data
USER node
EXPOSE 8787
HEALTHCHECK --start-period=30s --interval=30s --timeout=5s CMD wget -qO /dev/null "http://127.0.0.1:${PORT:-8787}/api/health"
CMD ["node", "apps/server/src/main.ts"]
