#!/usr/bin/env bash
set -euo pipefail

echo "[Zoltree Boot] Running Prisma PostgreSQL migrations..."
npx --workspace=backend prisma migrate deploy

echo "[Zoltree Boot] Starting service: $*"
exec "$@"
