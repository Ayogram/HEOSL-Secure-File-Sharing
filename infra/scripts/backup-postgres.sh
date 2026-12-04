#!/usr/bin/env bash
set -euo pipefail

# =============================================================================
# HERITAGE (HEOSL) Nightly PostgreSQL Backup Script
# - Backs up the entire database INCLUDING the permanent `audit_logs` ledger
# - Verifies archive integrity, generates SHA-256 checksum, logs audit_logs count
# - Enforces configurable retention (default: 30 days)
#
# Example crontab (runs daily at 02:30):
#   30 2 * * * /opt/heosl-fileshare/infra/scripts/backup-postgres.sh >> /var/log/heosl-backup.log 2>&1
# =============================================================================

APP_DIR="${APP_DIR:-/opt/heosl-fileshare}"
BACKUP_DIR="${BACKUP_DIR:-/data/heosl-backups/postgres}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-30}"
CONTAINER_NAME="${POSTGRES_CONTAINER:-heosl-postgres}"

if [ -f "${APP_DIR}/.env" ]; then
  # shellcheck disable=SC1091
  set -a
  source "${APP_DIR}/.env"
  set +a
fi

DB_NAME="${POSTGRES_DB:-heosl_fileshare}"
DB_USER="${POSTGRES_USER:-heosl_migrator}"
TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
BACKUP_FILE="${BACKUP_DIR}/heosl_pg_${TIMESTAMP}.sql.gz"

mkdir -p "${BACKUP_DIR}"
chmod 700 "${BACKUP_DIR}"

echo "[$(date -u --iso-8601=seconds)] Starting PostgreSQL backup for ${DB_NAME}..."

# Record audit_logs row count before dump for compliance verification
AUDIT_COUNT="$(docker exec "${CONTAINER_NAME}" psql -U "${DB_USER}" -d "${DB_NAME}" -tAc 'SELECT COUNT(*) FROM audit_logs;' | tr -d '[:space:]')"
echo "[$(date -u --iso-8601=seconds)] Current audit_logs row count: ${AUDIT_COUNT}"

# Consistent full SQL dump including schema, triggers, sequences, and audit_logs
docker exec "${CONTAINER_NAME}" pg_dump \
  -U "${DB_USER}" \
  -d "${DB_NAME}" \
  --clean \
  --if-exists \
  --no-owner \
  --format=plain \
  | gzip -9 > "${BACKUP_FILE}"

if [ ! -s "${BACKUP_FILE}" ]; then
  echo "[ERROR] Backup file is empty: ${BACKUP_FILE}" >&2
  rm -f "${BACKUP_FILE}"
  exit 1
fi

# Verify gzip integrity and write SHA-256 checksum
gzip -t "${BACKUP_FILE}"
sha256sum "${BACKUP_FILE}" > "${BACKUP_FILE}.sha256"

echo "[$(date -u --iso-8601=seconds)] Backup verified: ${BACKUP_FILE} (audit_logs=${AUDIT_COUNT})"

# Enforce retention policy
DELETED_COUNT="$(find "${BACKUP_DIR}" -type f \( -name 'heosl_pg_*.sql.gz' -o -name 'heosl_pg_*.sql.gz.sha256' \) -mtime +"${RETENTION_DAYS}" -print -delete | wc -l)"
echo "[$(date -u --iso-8601=seconds)] Retention cleanup (${RETENTION_DAYS} days): removed ${DELETED_COUNT} old file(s)."
