# syntax=docker/dockerfile:1
FROM node:24-bookworm-slim

LABEL org.opencontainers.image.title="Viva" \
      org.opencontainers.image.description="Spoken science viva for Class 9-10 students (Hindi, English, Hinglish)" \
      org.opencontainers.image.source="https://github.com/S-idz/viva" \
      org.opencontainers.image.licenses="MIT"

ENV NODE_ENV=production PORT=3000 DB_PATH=/data/viva.db
WORKDIR /app

# Dependencies first so code changes reuse this layer. --ignore-scripts: no dependency install
# scripts run at build time (none are needed: no native modules, SQLite is built into Node).
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm \
    npm ci --omit=dev --ignore-scripts --no-audit --no-fund

# App code stays owned by root, so the runtime user cannot modify it. Only /data is writable.
COPY server ./server
COPY public ./public
COPY content ./content
RUN mkdir -p /data && chown node:node /data

USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=3s --start-period=10s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node", "server/index.js"]
