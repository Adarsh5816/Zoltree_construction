FROM node:22-bookworm-slim AS base
WORKDIR /app

RUN apt-get update \
 && apt-get install -y --no-install-recommends curl gnupg chromium openssl ca-certificates bash \
 && curl -fsSL https://www.postgresql.org/media/keys/ACCC4CF8.asc | gpg --dearmor -o /usr/share/keyrings/pgdg.gpg \
 && echo "deb [signed-by=/usr/share/keyrings/pgdg.gpg] http://apt.postgresql.org/pub/repos/apt bookworm-pgdg main" > /etc/apt/sources.list.d/pgdg.list \
 && apt-get update \
 && apt-get install -y --no-install-recommends postgresql-client-17 \
 && rm -rf /var/lib/apt/lists/*

ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
ENV PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/usr/bin/chromium

COPY package.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY backend/package.json backend/
COPY frontend/package.json frontend/

RUN npm install --workspaces --include-workspace-root

COPY packages/shared packages/shared
COPY backend backend
COPY frontend frontend
COPY scripts scripts

RUN chmod +x scripts/backup-db.sh scripts/restore-db.sh scripts/docker-entrypoint.sh \
 && npm run build:shared \
 && npm --workspace=backend run prisma:generate \
 && npm run build:backend \
 && npm run build:frontend

ENV NODE_ENV=production
EXPOSE 4000
ENTRYPOINT ["/app/scripts/docker-entrypoint.sh"]
CMD ["node", "backend/dist/server.js"]
