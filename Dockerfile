FROM node:22-slim

WORKDIR /app

# Copy workspace manifests first for Docker layer caching
COPY .npmrc package.json ./
COPY artifacts/api-server/package.json ./artifacts/api-server/

RUN npm install --legacy-peer-deps --no-audit --no-fund

# Copy the rest of the repository and compile TypeScript + server/bot bundle
COPY . .
RUN npm run build && npm prune --omit=dev --legacy-peer-deps && npm cache clean --force

ENV NODE_ENV=production \
    PORT=3000 \
    ENABLE_DISCORD_BOT=true

EXPOSE 3000

# Starts the Express health endpoints (/ and /api/healthz) and the Discord bot when DISCORD_TOKEN is set.
# When DATABASE_URL is configured, state is persisted in external PostgreSQL without needing a local disk.
CMD ["node", "--enable-source-maps", "./artifacts/api-server/dist/index.mjs"]
