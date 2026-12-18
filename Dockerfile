FROM node:22-slim

WORKDIR /app

# Copy workspace manifests first for Docker layer caching
COPY package.json ./
COPY artifacts/api-server/package.json ./artifacts/api-server/

# Keep devDependencies installed because bot:start runs tsx
RUN npm install

# Copy the rest of the repository
COPY . .

# Ensure the persistent disk mount point exists in the image
RUN mkdir -p /app/artifacts/api-server/data

ENV NODE_ENV=production \
    npm_config_cache=/tmp/.npm \
    npm_config_update_notifier=false

CMD ["npm", "run", "bot:start", "--workspace=@workspace/api-server"]
