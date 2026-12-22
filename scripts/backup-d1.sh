#!/usr/bin/env bash
set -euo pipefail

# CNFANS Safe Cloudflare D1 Time-Travel & Local Export Backup Helper (V4.2.3)
# Stores SQL dumps OUTSIDE the git repo by default so production data is never committed.

DB_NAME="${CNFANS_D1_NAME:-cnfansuk-db}"
BACKUP_DIR="${CNFANS_BACKUP_DIR:-$HOME/Developer/cnfans/backups/d1}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT_FILE="${BACKUP_DIR}/${DB_NAME}-${STAMP}.sql"
WORKER_DIR="$(cd "$(dirname "$0")/../workers/catalog-api" && pwd)"

mkdir -p "${BACKUP_DIR}"
chmod 700 "${BACKUP_DIR}"

echo "[1/3] Recording Cloudflare D1 Time Travel bookmark for ${DB_NAME}..."
(
  cd "${WORKER_DIR}"
  WRANGLER_HIDE_BANNER=true npx wrangler d1 time-travel info "${DB_NAME}"
)

if [[ "${1:-}" == "--export" ]]; then
  echo "[2/3] Exporting remote D1 snapshot to ${OUT_FILE}..."
  (
    cd "${WORKER_DIR}"
    WRANGLER_HIDE_BANNER=true npx wrangler d1 export "${DB_NAME}" --remote --output "${OUT_FILE}"
  )
  chmod 600 "${OUT_FILE}"
  echo "[3/3] Backup saved ($(du -h "${OUT_FILE}" | awk '{print $1}')): ${OUT_FILE}"
else
  echo "[2/3] Bookmark-only mode completed (pass --export to also write a local SQL dump)."
  echo "[3/3] Restore command format:"
  echo "      cd \"${WORKER_DIR}\" && npx wrangler d1 time-travel restore ${DB_NAME} --bookmark=<BOOKMARK>"
fi
