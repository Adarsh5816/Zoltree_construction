#!/usr/bin/env bash
set -euo pipefail

if [ "$#" -lt 2 ]; then
  echo "Usage: $0 <encrypted-dump-file> <target-database-url>"
  exit 1
fi

ENC_FILE="$1"
TARGET_DB_URL="$(echo "$2" | sed -E 's/([?&])(schema|pgbouncer|connection_limit)=[^&]*//g; s/\?&/\?/; s/[?&]$//')"
SHA_FILE="${ENC_FILE}.sha256"
: "${BACKUP_ENCRYPTION_KEY:?BACKUP_ENCRYPTION_KEY is required}"

if [ -f "$SHA_FILE" ]; then
  echo "[Restore] Verifying SHA-256 checksum..."
  sha256sum -c "$SHA_FILE"
fi

TMP_DUMP="$(mktemp /tmp/sitebooks-restore-XXXXXX.dump)"
trap 'rm -f "$TMP_DUMP"' EXIT

echo "[Restore] Decrypting backup..."
openssl enc -d -aes-256-cbc -pbkdf2 -pass env:BACKUP_ENCRYPTION_KEY -in "$ENC_FILE" -out "$TMP_DUMP"

echo "[Restore] Restoring into target PostgreSQL database..."
pg_restore --clean --if-exists --no-owner --no-privileges --dbname="$TARGET_DB_URL" "$TMP_DUMP"

echo "[Restore] Database restoration completed successfully."
