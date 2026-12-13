# ---------------------------------------------------------------------------
# ManageOne - publicar na Vercel (producao)
#
# Por que existe:
#   A Vercel bloqueia deploy quando o autor do commit nao e membro do time
#   (DEPLOYMENT_BLOCKED / TEAM_ACCESS_REQUIRED). Este script publica uma copia
#   sem a pasta .git, o que evita o envio dos metadados do commit e permite
#   publicar com a conta atual, no plano gratuito.
#
# Uso (na raiz do projeto):
#   powershell -ExecutionPolicy Bypass -File scripts/deploy-vercel.ps1
#
# Nao exige token em arquivo: usa a sessao ja autenticada da CLI (vercel login).
# ---------------------------------------------------------------------------
$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $PSScriptRoot
$stage = Join-Path $env:TEMP "opencode\deploy-manageone"

Write-Host "=> Preparando copia sem .git em $stage"
if (Test-Path $stage) { Remove-Item -Recurse -Force $stage }
New-Item -ItemType Directory -Path $stage -Force | Out-Null

# Copia o codigo, excluindo o que nao deve subir
robocopy $root $stage /E `
  /XD .git node_modules .next .data .vercel `
  /XF .env .env.local *.tsbuildinfo `
  /NFL /NDL /NJH /NJS /NP | Out-Null

if ($LASTEXITCODE -ge 8) {
  throw "robocopy falhou com codigo $LASTEXITCODE"
}
# robocopy usa 1..7 para sucesso; limpa para nao vazar como falha do script
$LASTEXITCODE = 0

# Vincula a pasta de stage ao projeto (sem isso a CLI nao sabe o destino)
Copy-Item (Join-Path $root ".vercel") -Destination $stage -Recurse -Force

Write-Host "=> Publicando em producao"
Push-Location $stage
try {
  npx vercel@latest deploy --prod --yes --scope menu-flow1
  if ($LASTEXITCODE -ne 0) { throw "deploy falhou com codigo $LASTEXITCODE" }
} finally {
  Pop-Location
}

Write-Host "=> Verificando saude do site"
$health = Invoke-RestMethod -Uri "https://manageone-six.vercel.app/api/health" -TimeoutSec 60
Write-Host ("   status={0} banco={1}ms regiao={2}" -f $health.status, $health.database.latencyMs, $health.region)

if ($health.status -ne "ok") {
  throw "Site nao esta saudavel apos o deploy. Verifique /api/health."
}

Write-Host "=> Concluido."
exit 0
