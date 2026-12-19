FROM node:24-bookworm-slim AS dependencies
WORKDIR /app/backend
COPY backend/package*.json ./
RUN npm ci --omit=dev

FROM node:24-bookworm-slim AS web
WORKDIR /app/frontend
COPY frontend/package*.json ./
RUN npm ci --include=dev
COPY frontend/ ./
RUN npm test && npm run build
# The server sends these copies as they are instead of compressing every answer.
RUN find dist -type f \( -name '*.js' -o -name '*.css' -o -name '*.html' \) -exec gzip -k9 {} +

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
