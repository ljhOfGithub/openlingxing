FROM node:25-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
RUN npm ci
COPY tsconfig.base.json tsconfig.server.json vitest.config.ts ./
COPY shared ./shared
COPY server ./server
COPY web ./web
RUN npm run typecheck && npm run build

FROM node:25-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production PORT=8787 OLX_DB_PATH=/app/data/openlingxing.sqlite
COPY package.json package-lock.json .npmrc ./
RUN npm ci --omit=dev && mkdir -p /app/data && chown -R node:node /app
COPY --from=build --chown=node:node /app/server ./server
COPY --from=build --chown=node:node /app/shared ./shared
COPY --from=build --chown=node:node /app/web/dist ./web/dist
USER node
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:8787/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server/src/index.ts"]
