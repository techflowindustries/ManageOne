#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# ManageOne — atualização com verificação de saúde
#
# Uso (como usuário manageone, na pasta /opt/manageone):
#   ./deploy/update.sh
#
# Se algo falhar, o script para antes de reiniciar o serviço sempre que possível.
# Para voltar atrás: git checkout <commit-anterior> && ./deploy/update.sh
# ---------------------------------------------------------------------------
set -euo pipefail

APP_DIR="${APP_DIR:-/opt/manageone}"
SERVICE="${SERVICE:-manageone}"
HEALTH_URL="${HEALTH_URL:-http://127.0.0.1:3000/login}"

log() { printf '[%s] %s\n' "$(date '+%H:%M:%S')" "$*"; }
cd "$APP_DIR"

if [[ -d .git ]]; then
  log "Buscando código novo..."
  git pull --ff-only
else
  log "Sem repositório git: usando os arquivos já presentes."
fi

log "Instalando dependências exatas do lockfile..."
npm ci

log "Gerando cliente Prisma..."
npm run db:generate

log "Aplicando migrações do banco..."
npm run db:deploy

log "Gerando build de produção..."
npm run build

log "Reiniciando serviço..."
sudo systemctl restart "$SERVICE"

log "Aguardando a aplicação responder..."
for attempt in $(seq 1 30); do
  CODE="$(curl -s -o /dev/null -w '%{http_code}' "$HEALTH_URL" || true)"
  if [[ "$CODE" == "200" || "$CODE" == "307" ]]; then
    log "OK: $HEALTH_URL respondeu $CODE."
    exit 0
  fi
  sleep 2
done

log "FALHA: a aplicação não respondeu em 60s. Verifique: journalctl -u $SERVICE -n 80"
exit 1
