#!/usr/bin/env bash
# Restore a custom-format backup into the database named by DATABASE_URL.
# Deliberately gated: set CONFIRM_RESTORE=yes after verifying the target.
# Usage: CONFIRM_RESTORE=yes DATABASE_URL=... ./scripts/restore.sh /path/relay-....dump
set -euo pipefail

: "${DATABASE_URL:?DATABASE_URL is required}"
: "${1:?usage: restore.sh <backup.dump>}"
BACKUP="$1"
: "${CONFIRM_RESTORE:?Set CONFIRM_RESTORE=yes to overwrite the target database}"
[ "$CONFIRM_RESTORE" = "yes" ] || { echo 'Refusing: CONFIRM_RESTORE must be exactly yes' >&2; exit 1; }
[ -f "$BACKUP" ] || { echo "Backup not found: $BACKUP" >&2; exit 1; }

pg_restore --list "$BACKUP" >/dev/null
printf 'Restoring %s into %s\n' "$BACKUP" "${DATABASE_URL%%@*}@[redacted]" >&2
pg_restore --clean --if-exists --no-owner --no-privileges --dbname="$DATABASE_URL" "$BACKUP"

# Post-restore integrity checks (no secrets in output).
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -c 'SELECT COUNT(*) AS users FROM "User";'
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -c 'SELECT COUNT(*) AS payments FROM "PaymentRequest";'
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -c 'SELECT COUNT(*) AS invoices FROM "SubscriptionInvoice";'
printf 'RESTORE_OK\n'
