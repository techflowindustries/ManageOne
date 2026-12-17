#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# ManageOne — TESTE DE RESTAURAÇÃO do backup
#
# Restaura o backup mais recente num banco temporário exclusivo, confere as
# tabelas principais e remove somente o banco criado por esta execução.
#
# Uso:
#   sudo -u manageone /opt/manageone/scripts/restore-test.sh
#
# O papel PostgreSQL precisa de CREATEDB. O banco temporário recebe nome
# aleatório por execução; nenhum banco preexistente é removido ou reutilizado.
# ---------------------------------------------------------------------------
set -euo pipefail

ENV_FILE="${ENV_FILE:-/opt/manageone/.env}"
BACKUP_DIR="${BACKUP_DIR:-}"
TEST_DB_PREFIX="${TEST_DB_PREFIX:-${TEST_DB:-manageone_restoretest}}"

log() { printf '[%s] %s\n' "$(date '+%H:%M:%S')" "$*"; }

read_env() {
  local key="$1"
  [[ -f "$ENV_FILE" ]] || return 0
  grep -E "^${key}=" "$ENV_FILE" | head -n1 | cut -d= -f2- | tr -d '\r' \
    | sed -e 's/^"//' -e 's/"$//' -e "s/^'//" -e "s/'$//" || true
}

[[ -n "${DATABASE_URL:-}" ]] || DATABASE_URL="$(read_env DATABASE_URL)"
[[ -n "${DATABASE_URL:-}" ]] || { log "ERRO: DATABASE_URL não encontrada."; exit 1; }

# Mantém host, credenciais e parâmetros SSL, trocando somente o database.
if [[ "$DATABASE_URL" =~ ^(postgres(ql)?://[^/]+/)([^?]+)(\?.*)?$ ]]; then
  DB_PREFIX="${BASH_REMATCH[1]}"
  DB_QUERY="${BASH_REMATCH[4]:-}"
else
  log "ERRO: DATABASE_URL precisa ser uma URL PostgreSQL válida."
  exit 1
fi
# Remove opções exclusivas do Prisma; preservar parâmetros aceitos pelo libpq
# (por exemplo sslmode/channel_binding) para psql, createdb, pg_restore e dropdb.
if [[ -n "$DB_QUERY" ]]; then
  IFS='&' read -r -a QUERY_PARAMS <<< "${DB_QUERY#\?}"
  LIBPQ_PARAMS=()
  for param in "${QUERY_PARAMS[@]}"; do
    case "${param%%=*}" in
      schema|connection_limit|pool_timeout|pgbouncer|sslaccept) continue ;;
      *) LIBPQ_PARAMS+=("$param") ;;
    esac
  done
  DB_QUERY=""
  if (( ${#LIBPQ_PARAMS[@]} > 0 )); then
    DB_QUERY="?$(IFS='&'; printf '%s' "${LIBPQ_PARAMS[*]}")"
  fi
fi
ADMIN_URL="${DB_PREFIX}postgres${DB_QUERY}"

[[ -n "${BACKUP_PASSPHRASE:-}" ]] || BACKUP_PASSPHRASE="$(read_env BACKUP_PASSPHRASE)"
[[ -n "$BACKUP_DIR" ]] || BACKUP_DIR="$(read_env BACKUP_DIR)"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/manageone}"

[[ "$TEST_DB_PREFIX" =~ ^[a-zA-Z][a-zA-Z0-9_]*$ ]] || {
  log "ERRO: TEST_DB_PREFIX aceita somente letras, números e underscore."
  exit 1
}
# PostgreSQL limita identificadores a 63 bytes. Nome exclusivo por execução.
TEST_DB="${TEST_DB_PREFIX:0:40}_$(date +%s)_$$"
TEST_DB_URL="${DB_PREFIX}${TEST_DB}${DB_QUERY}"

LATEST="$(ls -1t "$BACKUP_DIR"/daily/manageone-* 2>/dev/null | head -n1 || true)"
[[ -n "$LATEST" ]] || { log "ERRO: nenhum backup em $BACKUP_DIR/daily."; exit 1; }
log "Backup escolhido: $LATEST"

WORK="$(mktemp -d)"
TEST_DB_CREATED=0
cleanup() {
  rm -rf "$WORK"
  if [[ "$TEST_DB_CREATED" == "1" ]]; then
    dropdb --maintenance-db="$ADMIN_URL" "$TEST_DB" >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT

DUMP="$LATEST"
if [[ "$LATEST" == *.enc ]]; then
  [[ -n "${BACKUP_PASSPHRASE:-}" ]] || { log "ERRO: backup criptografado e BACKUP_PASSPHRASE não definida."; exit 1; }
  DUMP="$WORK/restore.dump"
  openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 \
    -pass env:BACKUP_PASSPHRASE -in "$LATEST" -out "$DUMP"
  log "Backup descriptografado."
fi

# Não há dropdb preventivo: colisão significa abortar, nunca apagar o alvo.
EXISTS="$(psql --dbname="$ADMIN_URL" -tAc "SELECT 1 FROM pg_database WHERE datname = '$TEST_DB'")"
[[ -z "$EXISTS" ]] || { log "ERRO: nome temporário já existe; abortando sem remover banco."; exit 1; }
createdb --maintenance-db="$ADMIN_URL" "$TEST_DB"
TEST_DB_CREATED=1
log "Banco temporário exclusivo criado."

pg_restore --dbname="$TEST_DB_URL" --no-owner --no-privileges --exit-on-error "$DUMP"
log "Restauração concluída sem erro."

TABLES=(User Company Membership Customer Appointment Quote Product WorkOrder Subscription)
FAILED=0
for table in "${TABLES[@]}"; do
  COUNT="$(psql --dbname="$TEST_DB_URL" -tAc "SELECT count(*) FROM \"$table\";" 2>/dev/null || echo "ERRO")"
  if [[ "$COUNT" == "ERRO" ]]; then
    log "FALHA: tabela $table não respondeu."
    FAILED=1
  else
    log "  $table: $COUNT registro(s)"
  fi
done

dropdb --maintenance-db="$ADMIN_URL" "$TEST_DB"
TEST_DB_CREATED=0
log "Banco temporário removido."

if [[ "$FAILED" -ne 0 ]]; then
  log "RESULTADO: BACKUP REPROVADO."
  exit 1
fi

log "RESULTADO: backup restaura corretamente."
