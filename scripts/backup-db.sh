#!/usr/bin/env bash
set -euo pipefail

: "${DATABASE_URL:?DATABASE_URL is required}"
: "${BACKUP_ENCRYPTION_KEY:?BACKUP_ENCRYPTION_KEY is required}"
BACKUP_DIR="${BACKUP_DIR:-./backups}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-30}"

CLEAN_DB_URL="$(echo "$DATABASE_URL" | sed -E 's/([?&])(schema|pgbouncer|connection_limit)=[^&]*//g; s/\?&/\?/; s/[?&]$//')"

mkdir -p "$BACKUP_DIR"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT_FILE="$BACKUP_DIR/sitebooks-${STAMP}.dump.enc"
SHA_FILE="${OUT_FILE}.sha256"

echo "[Backup] Dumping and encrypting PostgreSQL database..."
pg_dump --format=custom --no-owner --no-privileges "$CLEAN_DB_URL" \
  | openssl enc -aes-256-cbc -pbkdf2 -salt -pass env:BACKUP_ENCRYPTION_KEY -out "$OUT_FILE"

sha256sum "$OUT_FILE" > "$SHA_FILE"

echo "[Backup] Created $OUT_FILE ($(wc -c < "$OUT_FILE") bytes)"
find "$BACKUP_DIR" -type f -name "sitebooks-*.dump.enc*" -mtime +"$RETENTION_DAYS" -delete
echo "[Backup] Pruned backups older than ${RETENTION_DAYS} days."
