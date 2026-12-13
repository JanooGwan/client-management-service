FROM node:24-bookworm-slim AS dependencies
WORKDIR /app/backend
COPY backend/package*.json ./
RUN npm ci --omit=dev

FROM scratch AS bindgen-amd64
ADD --checksum=sha256:b391448c4926ac4b11425a6752484d85164e72489d97804461d5e868c643b88a https://github.com/wasm-bindgen/wasm-bindgen/releases/download/0.2.105/wasm-bindgen-0.2.105-x86_64-unknown-linux-musl.tar.gz /cli.tar.gz
FROM scratch AS bindgen-arm64
ADD --checksum=sha256:26bec5b1e7ba80e0fd65e5d9f4c88c304f04d9c08d2a4da32ab31af8e2fee8eb https://github.com/wasm-bindgen/wasm-bindgen/releases/download/0.2.105/wasm-bindgen-0.2.105-aarch64-unknown-linux-musl.tar.gz /cli.tar.gz
FROM bindgen-${BUILDARCH} AS bindgen

FROM --platform=$BUILDPLATFORM rust:1.89.0-slim-bookworm AS core
COPY --from=bindgen /cli.tar.gz /tmp/
RUN tar -xzf /tmp/cli.tar.gz --strip-components=1 -C /usr/local/bin --wildcards '*/wasm-bindgen' && rustup target add wasm32-unknown-unknown
WORKDIR /app/frontend/core
COPY frontend/core/ ./
RUN cargo test --locked && sh build.sh

FROM node:24-bookworm-slim AS web
WORKDIR /app/frontend
COPY frontend/package*.json ./
RUN npm ci --include=dev
COPY frontend/ ./
COPY --from=core /app/frontend/generated ./generated
RUN npm run test:web && npm run build:web

FROM ubuntu:24.04
COPY --from=dependencies /usr/local/bin/node /usr/local/bin/node
RUN node --version
WORKDIR /app/backend
COPY --from=dependencies /app/backend/node_modules ./node_modules
COPY backend/package.json ./
COPY backend/src ./src
COPY backend/migrations ./migrations
COPY --from=web /app/frontend/dist /app/frontend/dist
RUN chmod -R a+rX package.json src migrations /app/frontend/dist
ENV NODE_ENV=production HOST=0.0.0.0 SERVE_WEB=true
USER ubuntu
CMD ["sh", "-c", "node src/migrate.ts && exec node src/server.ts"]
