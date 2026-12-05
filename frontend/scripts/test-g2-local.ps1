# Run from a local clone with backend/frontend dependencies and Chrome installed.
param(
  [string]$Node = 'node',
  [int]$FrontendPort = 5188,
  [int]$BackendPort = 3018,
  [ValidateSet('desktop', 'mobile')]
  [string]$Project = 'desktop'
)

$ErrorActionPreference = 'Stop'
if ((docker context inspect (docker context show) --format '{{.Endpoints.docker.Host}}') -notlike 'npipe://*') {
  throw 'G2 requires a local Windows Docker engine.'
}
$nodePath = (Get-Command $Node -ErrorAction Stop).Source
if ((& $nodePath --version) -notmatch '^v24\.') { throw 'Node 24 is required.' }
if ($FrontendPort -eq $BackendPort) { throw 'Frontend and backend ports must differ.' }
foreach ($port in @($FrontendPort, $BackendPort)) {
  if ($port -lt 1024 -or $port -gt 65535 -or (Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue)) {
    throw "Invalid or occupied test port: $port"
  }
}

$suffix = [guid]::NewGuid().ToString('N').Substring(0,8)
$env:NODE_ENV = 'development'
$env:POSTGRES_HOST = '127.0.0.1'
$env:POSTGRES_USER = 'trasu_g2'
$env:POSTGRES_DB = "trasu_g2_$suffix"
$env:POSTGRES_PASSWORD = [guid]::NewGuid().ToString('N')
$env:TRASU_G2_PASSWORD = [guid]::NewGuid().ToString('N')
$env:AUTH_ALLOW_LOCAL_HTTP = 'true'
$env:AUTH_LOOPBACK_PROXY_SECRET = ''
$env:CORS_ORIGINS = "http://127.0.0.1:$FrontendPort"
$env:TRASU_TEST_FRONTEND_PORT = $FrontendPort
$env:TRASU_DEV_API_PORT = $BackendPort
$env:TRASU_G2_E2E = '1'
$output = Join-Path ([IO.Path]::GetTempPath()) "trasu-g2-$suffix"
$id = docker run --pull never --rm -d --name "trasu-g2-$suffix" -p 127.0.0.1::5432 --tmpfs /var/lib/postgresql/data -e POSTGRES_USER -e POSTGRES_DB -e POSTGRES_PASSWORD postgres:17
if ($LASTEXITCODE) { throw 'Could not start disposable PostgreSQL 17.' }
$server = $null

try {
  $binding = docker port $id 5432/tcp
  if ($binding -notmatch '^127\.0\.0\.1:(\d+)$' -or $Matches[1] -eq '55432') {
    throw 'Unexpected PostgreSQL binding.'
  }
  $env:POSTGRES_PORT = $Matches[1]
  $ready = $false
  for ($i = 0; $i -lt 35; $i++) {
    docker exec $id pg_isready -q -h 127.0.0.1 -U trasu_g2 -d $env:POSTGRES_DB
    if (!$LASTEXITCODE) { $ready = $true; break }
    Start-Sleep -Milliseconds 500
  }
  if (!$ready) { throw 'Disposable PostgreSQL did not become ready.' }

  Push-Location (Join-Path $PSScriptRoot '../../backend')
  try {
    & $nodePath node_modules/@nestjs/cli/bin/nest.js build
    if ($LASTEXITCODE -or !(Test-Path 'dist/main.js')) { throw 'Backend build failed.' }
    & $nodePath -r ts-node/register node_modules/typeorm/cli.js -d src/database/data-source.ts migration:run |
      Select-String 'executed successfully'
    if ($LASTEXITCODE) { throw 'Migration failed.' }
    $fixture = & $nodePath -r ts-node/register test/support/seed-g2.ts
    if ($LASTEXITCODE) { throw 'Fixture failed.' }
    $actor = ($fixture | ConvertFrom-Json).actor
    if ($actor -notmatch '^[a-f0-9-]{36}$') { throw 'Unexpected fixture actor.' }
    $env:TRASU_G2_FIXTURE = $fixture
  } finally { Pop-Location }

  Push-Location (Join-Path $PSScriptRoot '..')
  try {
    $server = Start-Process -FilePath $nodePath -ArgumentList 'node_modules/vite/bin/vite.js','--host','127.0.0.1','--port',$FrontendPort,'--strictPort' -WindowStyle Hidden -PassThru
    $ready = $false
    for ($i = 0; $i -lt 35; $i++) {
      if ($server.HasExited) { throw 'Vite exited.' }
      try {
        $response = Invoke-WebRequest -Uri "http://127.0.0.1:$FrontendPort" -UseBasicParsing -TimeoutSec 1
        if ($response.StatusCode -eq 200) { $ready = $true; break }
      } catch {}
      Start-Sleep -Milliseconds 250
    }
    if (!$ready) { throw 'Vite did not become ready.' }
    & $nodePath node_modules/playwright/cli.js test tests/g2-postgres.spec.ts "--project=$Project" --workers=1 --reporter=line --trace=off --output $output
    if ($LASTEXITCODE) { throw 'Chrome-to-PostgreSQL walkthrough failed.' }
  } finally { Pop-Location }

  $query = "SELECT count(*) FROM audit_event WHERE actor_id='$actor' AND action='case:read' AND kind='read';"
  $reads = docker exec $id psql -U trasu_g2 -d $env:POSTGRES_DB -At -v ON_ERROR_STOP=1 -c $query
  if ($LASTEXITCODE -or $reads -cne '5') { throw 'Expected five successful audited reads.' }
  Write-Output 'Verified five persisted case-read audit events after the backend restart.'
} finally {
  if ($server -and !$server.HasExited) { Stop-Process -Id $server.Id }
  docker stop $id | Out-Null
}
