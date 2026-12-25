FROM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:24-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg bzip2 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build --chown=node:node /app ./
ENV NODE_ENV=production HOST=0.0.0.0 PORT=4400 DATA_DIR=/data MODELS_DIR=/data/models
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 4400
HEALTHCHECK CMD node -e "fetch('http://localhost:4400/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
# The app refuses to start here without APP_PASSWORD.
CMD ["node", "--disable-warning=ExperimentalWarning", "server/index.ts"]
