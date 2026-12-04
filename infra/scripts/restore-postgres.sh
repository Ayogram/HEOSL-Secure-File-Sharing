#!/usr/bin/env bash
set -euo pipefail

# =============================================================================
# HERITAGE (HEOSL) PostgreSQL Disaster-Recovery Restore Script
# Usage:
#   ./infra/scripts/restore-postgres.sh /data/heosl-backups/postgres/heosl_pg_YYYYMMDDTHHMMSSZ.sql.gz
# =============================================================================

if [ $# -lt 1 ]; then
  echo "Usage: $0 <path-to-backup.sql.gz>" >&2
  exit 1
fi

BACKUP_FILE="$1"
APP_DIR="${APP_DIR:-/opt/heosl-fileshare}"
CONTAINER_NAME="${POSTGRES_CONTAINER:-heosl-postgres}"

if [ ! -f "${BACKUP_FILE}" ]; then
  echo "ERROR: Backup file not found: ${BACKUP_FILE}" >&2
  exit 1
fi

if [ -f "${BACKUP_FILE}.sha256" ]; then
  echo "Verifying SHA-256 checksum..."
  sha256sum -c "${BACKUP_FILE}.sha256"
fi

if [ -f "${APP_DIR}/.env" ]; then
  # shellcheck disable=SC1091
  set -a
  source "${APP_DIR}/.env"
  set +a
fi

DB_NAME="${POSTGRES_DB:-heosl_fileshare}"
DB_USER="${POSTGRES_USER:-heosl_migrator}"

echo "WARNING: This will overwrite database '${DB_NAME}' with '${BACKUP_FILE}'."
read -r -p "Type RESTORE to continue: " CONFIRM
if [ "${CONFIRM}" != "RESTORE" ]; then
  echo "Restore cancelled."
  exit 0
fi

echo "Stopping API and worker containers..."
docker compose -f "${APP_DIR}/docker-compose.yml" stop api worker

echo "Restoring PostgreSQL backup (including audit_logs and immutability triggers)..."
gunzip -c "${BACKUP_FILE}" | docker exec -i "${CONTAINER_NAME}" psql -v ON_ERROR_STOP=1 -U "${DB_USER}" -d "${DB_NAME}"

RESTORED_AUDIT_COUNT="$(docker exec "${CONTAINER_NAME}" psql -U "${DB_USER}" -d "${DB_NAME}" -tAc 'SELECT COUNT(*) FROM audit_logs;' | tr -d '[:space:]')"
echo "Restore succeeded! Verified audit_logs row count: ${RESTORED_AUDIT_COUNT}"

echo "Restarting API and worker containers..."
docker compose -f "${APP_DIR}/docker-compose.yml" start api worker
echo "Done."
