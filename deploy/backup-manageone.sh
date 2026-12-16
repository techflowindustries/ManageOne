#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# ManageOne — backup do PostgreSQL (100% gratuito, roda na própria VM)
#
# O que faz:
#   1. pg_dump em formato custom (já comprimido)
#   2. verifica a integridade do arquivo (pg_restore --list)
#   3. criptografa com AES-256 se BACKUP_PASSPHRASE estiver definida
#   4. mantém 7 cópias diárias + 4 semanais
#   5. envia para fora da VM se RCLONE_REMOTE estiver definido
#
# Instalação:
#   sudo install -m 750 -o manageone -g manageone backup-manageone.sh /opt/manageone/scripts/
#   sudo crontab -u manageone -e
#   15 3 * * * /opt/manageone/scripts/backup-manageone.sh >> /var/log/manageone-backup.log 2>&1
#
# Teste o restore com restore-test.sh. Backup não testado não é backup.
# ---------------------------------------------------------------------------
set -euo pipefail

umask 077

ENV_FILE="${ENV_FILE:-/opt/manageone/.env}"
BACKUP_DIR="${BACKUP_DIR:-}"
DAILY_KEEP="${DAILY_KEEP:-7}"
WEEKLY_KEEP="${WEEKLY_KEEP:-4}"
STAMP="$(date +%Y%m%d-%H%M%S)"
DAY_OF_WEEK="$(date +%u)"   # 7 = domingo

log() { printf '[%s] %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*"; }

# Mostra só host/banco: usuário e senha da connection string nunca vão para o log.
redact_db_url() {
  local u="${1#*://}"
  printf '%s' "${u##*@}"
}

# O cron não carrega o .env: sem isto, DATABASE_URL/BACKUP_PASSPHRASE viriam
# vazios e o backup sairia em texto claro (e sem envio para fora da VM).
read_env() {
  local key="$1"
  [[ -f "$ENV_FILE" ]] || return 0
  # tr -d '\r' primeiro: um .env salvo no Windows terminaria com \r e as
  # aspas não seriam removidas, quebrando DATABASE_URL e a senha do backup.
  # "|| true": chave opcional ausente (ex.: RCLONE_REMOTE) não pode abortar o
  # script por causa de `set -euo pipefail`.
  grep -E "^${key}=" "$ENV_FILE" | head -n1 | cut -d= -f2- | tr -d '\r' \
    | sed -e 's/^"//' -e 's/"$//' -e "s/^'//" -e "s/'$//" || true
}

[[ -n "${DATABASE_URL:-}" ]] || DATABASE_URL="$(read_env DATABASE_URL)"
if [[ -z "${DATABASE_URL:-}" ]]; then
  log "ERRO: DATABASE_URL não encontrada (nem no ambiente, nem em $ENV_FILE)."
  exit 1
fi

[[ -n "${BACKUP_PASSPHRASE:-}" ]] || BACKUP_PASSPHRASE="$(read_env BACKUP_PASSPHRASE)"
[[ -n "${RCLONE_REMOTE:-}" ]] || RCLONE_REMOTE="$(read_env RCLONE_REMOTE)"
[[ -n "$BACKUP_DIR" ]] || BACKUP_DIR="$(read_env BACKUP_DIR)"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/manageone}"

# pg_dump não aceita os parâmetros de URL do Prisma (?schema=public).
DB_URL="${DATABASE_URL%%\?*}"

mkdir -p "$BACKUP_DIR/daily" "$BACKUP_DIR/weekly"

RAW="$BACKUP_DIR/daily/manageone-$STAMP.dump"
TMP="$(mktemp "$BACKUP_DIR/.manageone-$STAMP.XXXXXX")"
trap 'rm -f "$TMP"' EXIT

log "Iniciando backup de $(redact_db_url "$DB_URL")"
pg_dump --dbname="$DB_URL" --format=custom --no-owner --no-privileges --file="$TMP"

# Integridade: falha aqui significa arquivo corrompido, não backup.
pg_restore --list "$TMP" > /dev/null

if [[ -n "${BACKUP_PASSPHRASE:-}" ]]; then
  openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt \
    -pass env:BACKUP_PASSPHRASE -in "$TMP" -out "$RAW.enc"
  rm -f "$TMP"
  RAW_FILE="$RAW.enc"
else
  chmod 640 "$TMP"
  mv "$TMP" "$RAW"
  RAW_FILE="$RAW"
  log "AVISO: sem BACKUP_PASSPHRASE — cópia em texto claro. Defina a senha antes de enviar para fora da VM."
fi

SIZE="$(du -h "$RAW_FILE" | cut -f1)"
log "Backup criado: $RAW_FILE ($SIZE)"

if [[ "$DAY_OF_WEEK" == "7" ]]; then
  cp -p "$RAW_FILE" "$BACKUP_DIR/weekly/"
  log "Cópia semanal criada."
fi

# Retenção: mantém os N arquivos mais recentes de cada pasta.
prune() {
  local dir="$1" keep="$2"
  local files=() f sorted i=0 old
  # nullglob + filtro por arquivo existente: com arquivos criptografados
  # (*.dump.enc) o glob de *.dump não casa, e um `ls` com padrão literal
  # abortaria o script por causa de `set -euo pipefail` antes do envio externo.
  shopt -s nullglob
  for f in "$dir"/manageone-*.dump "$dir"/manageone-*.dump.enc; do
    [[ -f "$f" ]] && files+=("$f")
  done
  shopt -u nullglob
  ((${#files[@]} > 0)) || return 0
  sorted="$(ls -1t -- "${files[@]}")"
  while IFS= read -r old; do
    i=$((i + 1))
    if ((i > keep)); then
      rm -f -- "$old"
      log "Removido por retenção: $old"
    fi
  done <<< "$sorted"
}
prune "$BACKUP_DIR/daily" "$DAILY_KEEP"
prune "$BACKUP_DIR/weekly" "$WEEKLY_KEEP"

# Cópia externa opcional (rclone já configurado para um bucket gratuito:
# Oracle Object Storage, Cloudflare R2, Backblaze B2, Google Drive...).
if [[ -n "${RCLONE_REMOTE:-}" ]]; then
  if command -v rclone > /dev/null 2>&1; then
    rclone copy "$RAW_FILE" "$RCLONE_REMOTE" --quiet
    log "Enviado para $RCLONE_REMOTE"
  else
    log "AVISO: RCLONE_REMOTE definido, mas rclone não está instalado."
  fi
else
  log "Sem RCLONE_REMOTE: a cópia existe só nesta VM. Configure um destino externo."
fi

log "Backup concluído."
