#!/usr/bin/env bash
# Production database backup. Requires pg_dump on PATH and DATABASE_URL.
# Usage: BACKUP_DIR=/var/backups/relay ./scripts/backup.sh
set -euo pipefail

: "${DATABASE_URL:?DATABASE_URL is required}"
: "${BACKUP_DIR:?BACKUP_DIR is required}"
RETENTION="${BACKUP_RETENTION_DAYS:-30}"

mkdir -p "$BACKUP_DIR"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
FILE="$BACKUP_DIR/relay-$STAMP.dump"
TMP="$FILE.tmp"

# Custom format supports point-in-time table restores and parallel restore.
pg_dump --format=custom --no-owner --no-privileges --dbname="$DATABASE_URL" --file="$TMP"
mv "$TMP" "$FILE"

# Verify the dump before pruning anything.
pg_restore --list "$FILE" >/dev/null

find "$BACKUP_DIR" -maxdepth 1 -name 'relay-*.dump' -type f -mtime "+$RETENTION" -delete
printf 'BACKUP_OK %s\n' "$FILE"
