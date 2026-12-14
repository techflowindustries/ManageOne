# ---------------------------------------------------------------------------
# ManageOne - aplicar migracoes no banco de SANDBOX (Neon) com seguranca
#
# Por que existe:
#   `prisma migrate deploy` aplica TODAS as migracoes pendentes onde a
#   DATABASE_URL apontar. Um erro de copia/cola nessa variavel migra o banco
#   errado. Este script recebe a conexao sem eco, recusa alvos que parecem
#   producao/local e so entao executa - imprimindo a saida com host e URL
#   mascarados, para poder ser colada em conversa sem vazar credencial.
#
# Uso (na raiz do projeto):
#   powershell -ExecutionPolicy Bypass -File scripts/migrate-sandbox.ps1 -DryRun
#   powershell -ExecutionPolicy Bypass -File scripts/migrate-sandbox.ps1
#   powershell -ExecutionPolicy Bypass -File scripts/migrate-sandbox.ps1 -FromClipboard
#   powershell -ExecutionPolicy Bypass -File scripts/migrate-sandbox.ps1 -SelfTest
#
# A conexao pode vir de:
#   1) -ConnectionString  (evite: fica no historico do shell)
#   2) -FromClipboard     (copia direto do painel do Neon; sem digitacao)
#   3) $env:DATABASE_URL  (definida antes de chamar)
#   4) entrada oculta     (padrao: nada fica no historico)
#
# A variavel de ambiente e removida ao final, em qualquer caso.
# Nao define PREVIEW_DATABASE_ISOLATED: isso e decisao separada.
#
# Correcoes desta versao (bug "nao comeca com postgres://"):
#   - `String.Trim()` NAO remove BOM (U+FEFF) nem zero-width (U+200B) que
#     podem vir junto da colagem. A normalizacao agora remove os invisiveis
#     antes de validar e informa quantos removeu.
#   - A URI deixou de ser interpretada por [uri] (que falha quando a senha
#     tem "@", "#" ou "/"). O parser agora e explicito e usa o ULTIMO "@".
#   - Em terminal sem console (stdin em EOF) o script falha rapido, em vez de
#     travar esperando Read-Host.
#   - Portao de dados (scripts/sandbox-db-check.mjs): o host direto do Neon nao
#     contem o nome do projeto, entao antes de migrar o script consulta o banco
#     e ABORTA se houver empresa cadastrada - a prova de que nao e producao vem
#     do conteudo, nao do nome do host.
# ---------------------------------------------------------------------------
[CmdletBinding()]
param(
  [string]$ConnectionString,
  [string]$ExpectedDatabase = "neondb",
  [switch]$DryRun,
  [switch]$Yes,
  [switch]$FromClipboard,
  [switch]$SelfTest
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

# --------------------------- utilitarios -----------------------------------

function Get-MaskedHost([string]$hostName) {
  $parts = $hostName.Split(".")
  if ($parts.Count -lt 2) { return "****" }
  $first = $parts[0]
  if ($first.Length -gt 8) { $parts[0] = $first.Substring(0, 4) + "****" }
  elseif ($first.Length -gt 4) { $parts[0] = $first.Substring(0, 2) + "****" }
  else { $parts[0] = "****" }
  return ($parts -join ".")
}

function Get-Fingerprint([string]$value) {
  $sha = [System.Security.Cryptography.SHA256]::Create()
  try {
    $hash = $sha.ComputeHash([System.Text.Encoding]::UTF8.GetBytes($value))
    return (($hash[0..5] | ForEach-Object { $_.ToString("x2") }) -join "")
  } finally { $sha.Dispose() }
}

# Regiao deduzida do host do provedor (so para exibicao).
function Get-RegionHint([string]$hostName) {
  if ($hostName -match '(sa-east-1|us-east-1|us-east-2|us-west-2|eu-central-1|eu-west-1|eu-west-2|ap-southeast-1|ap-southeast-2)') {
    return $Matches[1]
  }
  return "(nao identificada)"
}

# SecureString -> texto. Nao ecoa, nao grava: a memoria do BSTR e zerada.
function Convert-SecureStringToPlainText($secure) {
  if ($null -eq $secure) { return "" }
  $bstr = [IntPtr]::Zero
  try {
    $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
  } finally {
    if ($bstr -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
  }
}

function Test-InteractiveConsole {
  try { return (-not [Console]::IsInputRedirected) } catch { return $false }
}

function Read-HiddenValue([string]$prompt) {
  Write-Host $prompt -NoNewline
  $secure = Read-Host -AsSecureString
  return Convert-SecureStringToPlainText $secure
}

# Normaliza a entrada bruta e informa o que foi removido.
# Nao devolve nada alem do texto: quem imprime e o chamador, ja mascarado.
function Get-NormalizedConnection([string]$raw) {
  $result = @{
    Text             = ""
    SourceLength     = 0
    RemovedInvisible = 0
    RemovedControl   = 0
    FirstCharCode    = -1
  }
  if ($null -eq $raw) { return $result }

  $text = [string]$raw
  $result.SourceLength = $text.Length
  if ($text.Length -gt 0) { $result.FirstCharCode = [int]$text[0] }

  # BOM, zero-width space/non-joiner/joiner, marcas de direcao, soft hyphen.
  # `String.Trim()` NAO remove estes caracteres - origem do bug relatado.
  $invisible = '[\uFEFF\u200B\u200C\u200D\u2060\u200E\u200F\u180E\u00AD\u2061-\u2064]'
  $result.RemovedInvisible = ([regex]::Matches($text, $invisible)).Count
  $text = [regex]::Replace($text, $invisible, '')

  # CR/LF/TAB e demais controles: colagem multilinha quebra a URL no meio.
  $control = '[\u0000-\u001F\u007F]'
  $result.RemovedControl = ([regex]::Matches($text, $control)).Count
  $text = [regex]::Replace($text, $control, '')

  $text = $text.Trim()
  # Aspas, crase e marcador de markdown que acompanham copias de documentacao.
  $text = $text.Trim('"', "'", '`', '*', ' ')

  # Se veio texto antes do esquema (comando de shell, bullet), recorta a partir
  # de "postgresql://" em vez de recusar por causa do prefixo.
  if ($text -notmatch '^postgres(ql)?://') {
    $found = [regex]::Match($text, 'postgres(ql)?://')
    if ($found.Success -and $found.Index -gt 0) { $text = $text.Substring($found.Index) }
  }

  $result.Text = $text
  return $result
}

# Decide o alvo: normaliza, valida esquema, faz o parse e aplica os bloqueios.
# Puro (sem I/O), para poder ser testado com URLs ficticias.
function Resolve-ConnectionTarget([string]$raw) {
  $normalized = Get-NormalizedConnection $raw
  $text = $normalized.Text

  $out = @{
    Ok             = $false
    Rejection      = $null
    Message        = $null
    Normalized     = $text
    Host           = ""
    MaskedHost     = ""
    Port           = 5432
    Database       = ""
    SslMode        = ""
    Region         = "(nao identificada)"
    IsPooler       = $false
    Fingerprint    = ""
    Normalization  = $normalized
  }

  if (-not $text) {
    $out.Rejection = "empty"
    $out.Message = "Nenhuma connection string informada (Enter sem conteudo ou colagem vazia)."
    return $out
  }

  if ($text -match 'COLE_A_CONNECTION_STRING|<[^>]*>') {
    $out.Rejection = "placeholder"
    $out.Message = "A conexao parece um placeholder (ex.: COLE_A_CONNECTION_STRING...). Cole a URL real do sandbox."
    return $out
  }

  if ($text -notmatch '^postgres(ql)?://') {
    $out.Rejection = "scheme"
    $firstCode = "(vazio)"
    if ($normalized.FirstCharCode -ge 0) { $firstCode = "U+{0:X4}" -f $normalized.FirstCharCode }
    $schemeIndex = $text.IndexOf("://")
    $out.Message = (
      "A conexao nao comeca com postgres:// ou postgresql://. " +
      "Diagnostico: {0} caractere(s) recebido(s), {1} invisivel(is) e {2} de controle removido(s), " +
      "primeiro caractere {3}, '://' na posicao {4}. " +
      "Use a 'Direct connection' do Neon e cole novamente (ou use -FromClipboard)."
    ) -f $normalized.SourceLength, $normalized.RemovedInvisible, $normalized.RemovedControl, $firstCode, $schemeIndex
    return $out
  }

  # Parse explicito: `.*` guloso garante que o separador seja o ULTIMO "@",
  # preservando senhas que contem "@", "#", "/" ou ":".
  $pattern = '^(?<scheme>postgres(ql)?)://(?<userinfo>.*)@(?<host>[^/:?]+)(?::(?<port>\d{1,5}))?/(?<db>[^?]*)(?:\?(?<query>.*))?$'
  $m = [regex]::Match($text, $pattern)
  if (-not $m.Success) {
    $out.Rejection = "unparsable"
    $out.Message = "Nao foi possivel interpretar a connection string (formato esperado: postgresql://usuario:senha@host:porta/banco?parametros)."
    return $out
  }

  $dbHost = $m.Groups["host"].Value
  $dbName = $m.Groups["db"].Value
  if (-not $dbName) { $dbName = "(padrao)" }

  $port = 5432
  if ($m.Groups["port"].Success -and $m.Groups["port"].Value) {
    $port = [int]$m.Groups["port"].Value
  }

  $sslMode = ""
  if ($m.Groups["query"].Success) {
    $ssl = [regex]::Match($m.Groups["query"].Value, 'sslmode=([a-zA-Z]+)')
    if ($ssl.Success) { $sslMode = $ssl.Groups[1].Value.ToLower() }
  }

  $out.Host        = $dbHost
  $out.MaskedHost  = Get-MaskedHost $dbHost
  $out.Port        = $port
  $out.Database    = $dbName
  $out.SslMode     = $sslMode
  $out.Region      = Get-RegionHint $dbHost
  $out.IsPooler    = [bool]($dbHost -match 'pooler')
  $out.Fingerprint = Get-Fingerprint $text

  if ($dbHost -in @("localhost", "127.0.0.1", "::1", "0.0.0.0")) {
    $out.Rejection = "local"
    $out.Message = "Destino e um banco LOCAL ($dbHost). Este script e para o sandbox gerenciado (Neon). Para o banco local use 'npm run db:migrate'."
    return $out
  }

  if ($dbHost -match '(^|[.-])prod(uction)?([.-]|$)' -or $dbName -match 'prod') {
    $out.Rejection = "prod"
    $out.Message = "Destino parece PRODUCAO (host/banco com 'prod'). Abortado sem executar nada."
    return $out
  }

  $out.Ok = $true
  return $out
}

# Linhas do relatorio do alvo, sempre mascaradas. Usada tambem no -SelfTest.
function Format-TargetLines($target, [string]$sources) {
  $ssl = "(nao informado)"
  if ($target.SslMode) { $ssl = $target.SslMode }
  $pooler = "nao"
  if ($target.IsPooler) { $pooler = "SIM (nao recomendado para migracao)" }
  return @(
    ""
    "Alvo da migracao"
    "  origem : $sources"
    "  host   : $($target.MaskedHost)"
    "  porta  : $($target.Port)"
    "  banco  : $($target.Database)"
    "  regiao : $($target.Region)"
    "  sslmode: $ssl"
    "  pooler : $pooler"
    "  impressao digital: $($target.Fingerprint)"
  )
}

# Executa um comando do Prisma com a conexao apenas no processo filho.
# Devolve @{ ExitCode; Output } com a saida ainda crua. Nada vai para disco.
function Invoke-Prisma([string]$Command, [string]$ConnectionString, [string]$Label) {
  $previous = $env:DATABASE_URL
  $env:DATABASE_URL = $ConnectionString
  # PowerShell 5.1 transforma stderr de comando nativo em NativeCommandError
  # quando ErrorActionPreference=Stop; aqui a saida e capturada de proposito.
  $saved = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try {
    $text = (& npx.cmd prisma @($Command -split "\s+") 2>&1 | Out-String)
    $code = $LASTEXITCODE
  } finally {
    $ErrorActionPreference = $saved
    if ($null -eq $previous) { Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue }
    else { $env:DATABASE_URL = $previous }
  }
  return @{ ExitCode = $code; Output = $text }
}

# Remove qualquer eco de conexao/credencial antes de imprimir.
function Protect-Output([string]$text, [string]$ConnectionString, [string]$dbHost, [string]$masked) {
  $safe = [string]$text
  if ($ConnectionString) { $safe = $safe.Replace($ConnectionString, "<conexao-oculta>") }
  if ($dbHost) { $safe = $safe.Replace($dbHost, $masked) }
  $safe = [regex]::Replace($safe, 'postgres(ql)?://\S+', '<conexao-oculta>')
  $safe = [regex]::Replace($safe, '(?i)(password|senha|pwd)\s*=\s*\S+', 'password=****')
  return $safe
}

# Portao de seguranca: consulta o banco (somente leitura) antes e depois.
#
# O host de uma conexao direta do Neon NAO contem o nome do projeto, entao o
# unico jeito de provar que o banco nao e producao e olhar o conteudo: um
# sandbox nao tem empresas cadastradas.
function Invoke-DbCheck([string]$Phase, [string]$ConnectionString) {
  $previous = $env:DATABASE_URL
  $env:DATABASE_URL = $ConnectionString
  $saved = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try {
    $raw = (& node scripts/sandbox-db-check.mjs $Phase 2>&1 | Out-String).Trim()
    $code = $LASTEXITCODE
  } finally {
    $ErrorActionPreference = $saved
    if ($null -eq $previous) { Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue }
    else { $env:DATABASE_URL = $previous }
  }

  $json = $null
  $line = ($raw -split "`r?`n" | Where-Object { $_.Trim().StartsWith("{") } | Select-Object -Last 1)
  if ($line) { try { $json = $line | ConvertFrom-Json } catch { $json = $null } }

  if (-not $json) {
    return @{
      ExitCode = $code
      Ok = $false
      Code = "check_failed"
      Message = "Verificacao do banco nao devolveu resultado legivel."
      Data = $null
    }
  }

  return @{
    ExitCode = $code
    Ok = [bool]$json.ok
    Code = $json.code
    Message = $json.message
    Data = $json
  }
}

# --------------------------- autoteste -------------------------------------
# Valida normalizacao e bloqueios com URLs ficticias. Nunca toca em banco.

if ($SelfTest) {
  $secret = "senha-teste-123"
  $base = "postgresql://manageone:$secret@ep-sandbox-abc123.sa-east-1.aws.neon.tech/manageone?sslmode=require"

  $cases = @(
    @{ Name = "URL limpa";              Input = $base;                                                   Expect = "ok" },
    @{ Name = "BOM no inicio";          Input = ([char]0xFEFF) + $base;                                 Expect = "ok" },
    @{ Name = "ZWSP no inicio";         Input = ([char]0x200B) + $base;                                 Expect = "ok" },
    @{ Name = "BOM + ZWSP + CRLF";      Input = ([char]0xFEFF) + ([char]0x200B) + $base + "`r`n";       Expect = "ok" },
    @{ Name = "CRLF no meio";           Input = $base.Replace(".sa-east-1", ".sa-east-1`r`n");          Expect = "ok" },
    @{ Name = "aspas e crase";          Input = "`"$base`"";                                            Expect = "ok" },
    @{ Name = "prefixo de texto";       Input = "Copiar: $base";                                        Expect = "ok" },
    @{ Name = "prefixo de shell";       Input = "psql $base";                                           Expect = "ok" },
    @{ Name = "senha com @";            Input = "postgresql://u:p@ss-word@ep-sandbox-x.sa-east-1.aws.neon.tech/manageone"; Expect = "ok" },
    @{ Name = "sem sslmode";            Input = "postgresql://u:p@ep-sandbox-y.sa-east-1.aws.neon.tech/manageone";        Expect = "ok" },
    @{ Name = "localhost";              Input = "postgresql://u:p@localhost:5433/gestao360";            Expect = "local" },
    @{ Name = "host com prod";          Input = "postgresql://u:p@ep-prod-main-1.sa-east-1.aws.neon.tech/manageone";     Expect = "prod" },
    @{ Name = "placeholder";            Input = "COLE_A_CONNECTION_STRING_DIRETA_DO_SANDBOX";          Expect = "placeholder" },
    @{ Name = "esquema errado";         Input = "postgress://u:p@ep-sandbox-z.sa-east-1.aws.neon.tech/manageone";         Expect = "scheme" },
    @{ Name = "vazio";                  Input = "";                                                     Expect = "empty" }
  )

  $failures = 0
  Write-Host ""
  Write-Host "SELFTEST - normalizacao e bloqueios (URLs ficticias)" -ForegroundColor Cyan
  Write-Host ""

  foreach ($case in $cases) {
    $target = Resolve-ConnectionTarget $case.Input
    $actual = "ok"
    if (-not $target.Ok) { $actual = $target.Rejection }

    $pass = ($actual -eq $case.Expect)
    if (-not $pass) { $failures++ }

    $detail = ""
    if ($actual -eq "ok") {
      $detail = "$($target.MaskedHost) / $($target.Database) / $($target.Region) / ssl=$($target.SslMode)"
    } else {
      $detail = $target.Message
    }

    $label = "FALHOU"
    if ($pass) { $label = "ok    " }
    Write-Host ("  [{0}] {1,-18} esperado={2,-12} obtido={3}" -f $label, $case.Name, $case.Expect, $actual)
    if (-not $pass) { Write-Host ("         {0}" -f $detail) -ForegroundColor Red }
  }

  # Casos extras de mascaramento: nenhuma saida pode conter senha ou host real.
  Write-Host ""
  foreach ($case in @($cases[0], $cases[1], $cases[3], $cases[8])) {
    $target = Resolve-ConnectionTarget $case.Input
    $lines = (Format-TargetLines $target "teste") -join "`n"
    if ($lines -match [regex]::Escape($secret) -or $lines -match 'ep-sandbox-abc123') {
      Write-Host "  [FALHOU] vazamento no relatorio do alvo ($($case.Name))" -ForegroundColor Red
      $failures++
    }
  }

  $leak = Protect-Output -text "conexao $base falhou para ep-sandbox-abc123.sa-east-1.aws.neon.tech" `
    -ConnectionString $base -dbHost "ep-sandbox-abc123.sa-east-1.aws.neon.tech" -masked "ep-s****.sa-east-1.aws.neon.tech"
  if ($leak -match [regex]::Escape($secret) -or $leak -match 'ep-sandbox-abc123') {
    Write-Host "  [FALHOU] Protect-Output vazou credencial/host" -ForegroundColor Red
    $failures++
  } else {
    Write-Host "  [ok    ] mascara relatorio do alvo e saida do Prisma"
  }

  Write-Host ""
  if ($failures -eq 0) {
    Write-Host "SELFTEST OK: $($cases.Count) casos + mascaramento." -ForegroundColor Green
    exit 0
  }
  Write-Host "SELFTEST FALHOU: $failures problema(s)." -ForegroundColor Red
  exit 1
}

# --------------------------- 1. obter a conexao ----------------------------
$sources = @()
if ($PSBoundParameters.ContainsKey("ConnectionString")) {
  # Inclui string vazia: quem passou o parametro quer ser avisado de que veio vazio.
  $sources += "parametro"
} elseif ($FromClipboard) {
  try { $ConnectionString = (@(Get-Clipboard) -join "`n") }
  catch { throw "Nao foi possivel ler a area de transferencia: $($_.Exception.Message)" }
  $sources += "area de transferencia"
} elseif ($env:DATABASE_URL) {
  $ConnectionString = $env:DATABASE_URL
  $sources += "env var"
} else {
  if (-not (Test-InteractiveConsole)) {
    throw "Entrada interativa indisponivel (stdin nao e um console). Rode em uma janela do PowerShell ou use -FromClipboard."
  }
  $ConnectionString = Read-HiddenValue "Connection string do sandbox (entrada oculta): "
  $sources += "entrada oculta"
}

$target = Resolve-ConnectionTarget $ConnectionString
if (-not $target.Ok) {
  # Erro de entrada do usuario: mensagem limpa, sem o ruido de ErrorRecord.
  Write-Host ""
  Write-Host $target.Message -ForegroundColor Red
  Write-Host ""
  exit 2
}

$ConnectionString = $target.Normalized
$dbHost = $target.Host
$masked = $target.MaskedHost

# --------------------------- 2. confirmar o alvo ---------------------------
Format-TargetLines $target ($sources -join ', ') | ForEach-Object { Write-Host $_ }
Write-Host ""
Write-Host "Confira: o host deve ser do projeto manageone-sandbox, nunca o de producao." -ForegroundColor Yellow

if ($target.Region -eq "(nao identificada)") {
  Write-Host "Regiao nao reconhecida no host. Se nao for o manageone-sandbox, cancele." -ForegroundColor Yellow
}
if ($target.IsPooler) {
  Write-Host "Use a conexao DIRETA (sem '-pooler'): migrations nao passam bem por pgbouncer." -ForegroundColor Yellow
}
if ($ExpectedDatabase -and $target.Database -notlike "*$ExpectedDatabase*") {
  Write-Host "AVISO: o banco '$($target.Database)' nao contem '$ExpectedDatabase'." -ForegroundColor Yellow
}
if ($target.Normalization.RemovedInvisible -gt 0 -or $target.Normalization.RemovedControl -gt 0) {
  Write-Host ("Nota: {0} invisivel(is) e {1} de controle removido(s) da colagem." -f `
    $target.Normalization.RemovedInvisible, $target.Normalization.RemovedControl) -ForegroundColor DarkGray
}

if ($DryRun) {
  Write-Host ""
  Write-Host "DRY RUN: nada foi executado (nenhuma conexao aberta)." -ForegroundColor Green
  exit 0
}

# --------------------------- portao de seguranca ---------------------------
Write-Host ""
Write-Host "=> verificacao de seguranca do banco (somente leitura)" -ForegroundColor Cyan
$pre = Invoke-DbCheck -Phase "pre" -ConnectionString $ConnectionString

if ($pre.Data) {
  $d = $pre.Data
  Write-Host ("  banco  : {0} (role {1}, PG {2})" -f $d.database, $d.role, $d.version)
  Write-Host ("  migracoes ja aplicadas : {0}" -f $d.appliedCount)
  Write-Host ("  empresas cadastradas   : {0}" -f $d.companies)
}

if (-not $pre.Ok) {
  Write-Host ""
  Write-Host $pre.Message -ForegroundColor Red
  Write-Host "MIGRACAO BLOQUEADA. Nada foi aplicado." -ForegroundColor Red
  if ($pre.ExitCode -eq 3) { exit 3 }
  exit 4
}

Write-Host ""
Write-Host $pre.Message -ForegroundColor Green

if (-not $Yes) {
  $answer = Read-Host "Digite 'migrar' para aplicar as migracoes nesse banco"
  if ($answer -ne "migrar") {
    Write-Host "Cancelado. Nenhuma migracao foi executada." -ForegroundColor Yellow
    exit 1
  }
}

# --------------------------- 3. executar ----------------------------------
Write-Host ""
Write-Host "=> npx prisma migrate deploy" -ForegroundColor Cyan
$deploy = Invoke-Prisma -Command "migrate deploy" -ConnectionString $ConnectionString -Label "deploy"
$exitCode = $deploy.ExitCode

Write-Host ""
Protect-Output -text $deploy.Output -ConnectionString $ConnectionString -dbHost $dbHost -masked $masked | ForEach-Object { $_.Trim() | Write-Host }

Write-Host ""
if ($exitCode -eq 0) {
  Write-Host "MIGRACOES APLICADAS (codigo 0). DATABASE_URL restaurada." -ForegroundColor Green
} else {
  Write-Host "FALHOU (codigo $exitCode). Variavel DATABASE_URL restaurada; nenhuma migracao parcial." -ForegroundColor Red
  exit $exitCode
}

# --------------------------- 4. conferir -----------------------------------
Write-Host ""
Write-Host "=> npx prisma migrate status" -ForegroundColor Cyan
$status = Invoke-Prisma -Command "migrate status" -ConnectionString $ConnectionString -Label "status"
Protect-Output -text $status.Output -ConnectionString $ConnectionString -dbHost $dbHost -masked $masked | ForEach-Object { $_.Trim() | Write-Host }

Write-Host ""
if ($status.ExitCode -eq 0) {
  Write-Host "BANCO EM DIA (status codigo 0)." -ForegroundColor Green
} else {
  Write-Host "Migracao aplicada, mas 'migrate status' retornou $($status.ExitCode). Leia a saida acima antes de seguir." -ForegroundColor Yellow
  exit $status.ExitCode
}

# --------------------------- 5. conferir o schema criado -------------------
Write-Host ""
Write-Host "=> conferencia do schema (somente leitura)" -ForegroundColor Cyan
$post = Invoke-DbCheck -Phase "post" -ConnectionString $ConnectionString

if ($post.Data) {
  $d = $post.Data
  Write-Host ("  migracoes : {0}" -f $d.appliedCount)
  Write-Host ("  empresas  : {0}" -f $d.companies)
}

Write-Host ""
if ($post.Ok) {
  Write-Host $post.Message -ForegroundColor Green
  Write-Host "Proximo passo: definir PREVIEW_DATABASE_ISOLATED=true no escopo Preview." -ForegroundColor Cyan
  exit 0
}

Write-Host $post.Message -ForegroundColor Red
if ($post.ExitCode -eq 5) { exit 5 }
exit 4
