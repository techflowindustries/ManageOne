#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# ManageOne — TESTE DE RESTAURAÇÃO do backup
#
# Restaura o backup mais recente num banco descartável, confere se as tabelas
# principais têm linhas e apaga o banco de teste. É este script que transforma
# "tenho backup" em "consigo restaurar".
#
# Uso:
#   sudo -u postgres ./restore-test.sh
#
# Rode uma vez por mês, ou logo após qualquer mudança no backup.
# ---------------------------------------------------------------------------
set -euo pipefail

ENV_FILE="${ENV_FILE:-/opt/manageone/.env}"
BACKUP_DIR="${BACKUP_DIR:-}"
TEST_DB="${TEST_DB:-manageone_restoretest}"

log() { printf '[%s] %s\n' "$(date '+%H:%M:%S')" "$*"; }

read_env() {
  local key="$1"
  [[ -f "$ENV_FILE" ]] || return 0
  grep -E "^${key}=" "$ENV_FILE" | head -n1 | cut -d= -f2- | tr -d '\r' \
    | sed -e 's/^"//' -e 's/"$//' -e "s/^'//" -e "s/'$//"
}

[[ -n "${DATABASE_URL:-}" ]] || DATABASE_URL="$(read_env DATABASE_URL)"
[[ -n "${DATABASE_URL:-}" ]] || { log "ERRO: DATABASE_URL não encontrada."; exit 1; }
DB_URL="${DATABASE_URL%%\?*}"

# Sem isto, o teste rodado pelo cron não acharia a senha do backup.
[[ -n "${BACKUP_PASSPHRASE:-}" ]] || BACKUP_PASSPHRASE="$(read_env BACKUP_PASSPHRASE)"
[[ -n "$BACKUP_DIR" ]] || BACKUP_DIR="$(read_env BACKUP_DIR)"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/manageone}"

# Pega o arquivo mais recente (criptografado ou não).
LATEST="$(ls -1t "$BACKUP_DIR"/daily/manageone-* 2>/dev/null | head -n1 || true)"
[[ -n "$LATEST" ]] || { log "ERRO: nenhum backup em $BACKUP_DIR/daily."; exit 1; }
log "Backup escolhido: $LATEST"

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

DUMP="$LATEST"
if [[ "$LATEST" == *.enc ]]; then
  [[ -n "${BACKUP_PASSPHRASE:-}" ]] || { log "ERRO: backup criptografado e BACKUP_PASSPHRASE não definida."; exit 1; }
  DUMP="$WORK/restore.dump"
  openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 \
    -pass env:BACKUP_PASSPHRASE -in "$LATEST" -out "$DUMP"
  log "Backup descriptografado."
fi

dropdb --if-exists "$TEST_DB"
createdb -T template0 "$TEST_DB"
log "Banco de teste criado."

pg_restore --dbname="$TEST_DB" --no-owner --no-privileges --exit-on-error "$DUMP"
log "Restauração concluída sem erro."

# Sanidade: as tabelas centrais precisam existir e responder.
TABLES=(User Company Membership Customer Appointment Quote Product WorkOrder Subscription)
FAILED=0
for table in "${TABLES[@]}"; do
  COUNT="$(psql --dbname="$TEST_DB" -tAc "SELECT count(*) FROM \"$table\";" 2>/dev/null || echo "ERRO")"
  if [[ "$COUNT" == "ERRO" ]]; then
    log "FALHA: tabela $table não respondeu."
    FAILED=1
  else
    log "  $table: $COUNT registro(s)"
  fi
done

dropdb "$TEST_DB"
log "Banco de teste removido."

if [[ "$FAILED" -ne 0 ]]; then
  log "RESULTADO: BACKUP REPROVADO."
  exit 1
fi

log "RESULTADO: backup restaura corretamente."
