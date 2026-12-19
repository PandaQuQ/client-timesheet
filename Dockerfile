# syntax=docker/dockerfile:1
FROM node:24.24.0-bookworm-slim AS build
WORKDIR /app
RUN apt-get update \
 && apt-get install -y --no-install-recommends git openssh-client ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && mkdir -p -m 0700 /root/.ssh \
 && ssh-keyscan -t ed25519 github.com >> /root/.ssh/known_hosts \
 && git config --global url."ssh://git@github.com/PandaQuQ/signal-dom.git".insteadOf "https://github.com/PandaQuQ/signal-dom.git"
COPY package.json package-lock.json ./
RUN --mount=type=ssh,id=signal_dom \
    npm config set fetch-retries 5 \
 && npm config set fetch-retry-mintimeout 20000 \
 && npm config set fetch-retry-maxtimeout 120000 \
 && npm ci
COPY tsconfig.json tsconfig.client.json vite.config.ts ./
COPY client ./client
COPY shared ./shared
RUN npm run build

FROM node:24.24.0-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY server ./server
COPY shared ./shared
COPY --from=build /app/dist ./dist
# Loopback is the default outside the container; inside, listen on all interfaces (the tunnel is the only way in).
ENV HOST=0.0.0.0
ENV PORT=8787
# SQLite lives in a volume-mountable directory owned by the runtime user.
RUN mkdir -p /app/data && chown node:node /app/data
ENV DATABASE_PATH=/app/data/timesheet.db
USER node
EXPOSE 8787
CMD ["npm", "start"]
