# syntax=docker/dockerfile:1

# ---- build: install all deps and compile server + client ----
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY client/package.json client/
RUN npm ci
COPY server server
COPY client client
RUN npm run build

# ---- runtime: server production deps + compiled output only ----
FROM node:22-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY client/package.json client/
RUN npm ci --omit=dev --workspace server --include-workspace-root=false \
  && npm cache clean --force \
  && mkdir -p /data && chown node:node /data
COPY --from=build /app/server/dist server/dist
COPY --from=build /app/client/dist client/dist

ENV HOST=0.0.0.0 \
    PORT=1234 \
    PERSISTENCE=file \
    DATA_DIR=/data \
    STATIC_DIR=/app/client/dist
VOLUME ["/data"]
EXPOSE 1234
USER node
HEALTHCHECK --interval=15s --timeout=3s --start-period=5s \
  CMD wget -qO- http://127.0.0.1:1234/healthz >/dev/null || exit 1
CMD ["node", "server/dist/index.js"]
