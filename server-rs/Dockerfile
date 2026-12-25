# syntax=docker/dockerfile:1.7
# v2.0 single-container image: signal-dom frontend (dist/) + Rust timesheet-server + embedded ledger-store.
# Build from repository root with BuildKit SSH forwarding for private repos:
#   DOCKER_BUILDKIT=1 docker build \
#     --ssh signal_dom=~/.ssh/signal_dom_ro \
#     --ssh ledger_store=~/.ssh/ledger_store_ro \
#     -f server-rs/Dockerfile -t client-timesheet-rs:v2 .

FROM node:24.24.0-bookworm-slim AS frontend-builder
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

FROM rust:1.85-bookworm AS rust-builder
WORKDIR /src/server-rs

RUN apt-get update && apt-get install -y --no-install-recommends \
      openssh-client git ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && mkdir -p -m 0700 /root/.ssh \
    && ssh-keyscan -t ed25519 github.com >> /root/.ssh/known_hosts \
    && git config --global url."ssh://git@github.com/PandaQuQ/ledger-store.git".insteadOf "https://github.com/PandaQuQ/ledger-store.git"

COPY server-rs/Cargo.toml server-rs/Cargo.lock ./
COPY server-rs/src ./src
COPY server-rs/assets ./assets
COPY server-rs/tests ./tests

# Allow Cargo to fetch git dependencies via SSH when BuildKit --ssh is forwarded.
ENV CARGO_NET_GIT_FETCH_WITH_CLI=true
RUN --mount=type=ssh,id=ledger_store \
    --mount=type=cache,target=/usr/local/cargo/registry \
    --mount=type=cache,target=/src/server-rs/target \
    cargo build --release --locked --bin timesheet-server \
    && cp /src/server-rs/target/release/timesheet-server /usr/local/bin/timesheet-server

FROM debian:bookworm-slim AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates curl python3 \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --system app && useradd --system --gid app --home /app app

WORKDIR /app
COPY --from=rust-builder /usr/local/bin/timesheet-server /usr/local/bin/timesheet-server
COPY --from=frontend-builder /app/dist/client /app/dist

RUN mkdir -p /data/ledger /data/files && chown -R app:app /data /app

USER app
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8787 \
    LEDGER_DIR=/data/ledger \
    FILES_DIR=/data/files \
    STATIC_DIR=/app/dist

EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD curl -fsS http://127.0.0.1:8787/api/config > /dev/null || exit 1

ENTRYPOINT ["/usr/local/bin/timesheet-server"]
CMD ["serve"]
