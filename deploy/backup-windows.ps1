#Requires -Version 5.1
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [string]$PrivateDirectory,
  [ValidateSet('Weekly', 'PreMigration')]
  [string]$Kind = 'Weekly',
  [switch]$Execute
)

$ErrorActionPreference = 'Stop'
if (!$Execute) {
  "Backup plan only: $Kind; no credentials read, no connection, no task registration."
  return
}

function Invoke-BackupDocker {
  param([string]$Stage, [string[]]$Arguments)
  $ErrorActionPreference = 'Continue'
  $output = @(docker @Arguments 2>&1)
  if ($LASTEXITCODE -ne 0) { throw "Docker stage failed: $Stage" }
  return $output
}

$stage = 'local prerequisites'
$ca = $null
$lock = $null
$previous = @{}
try {
  if (!(Test-Path -LiteralPath $PrivateDirectory -PathType Container)) { throw 'Missing private directory' }
  $private = (Resolve-Path -LiteralPath $PrivateDirectory).Path
  $repo = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..')).TrimEnd('\') + '\'
  if (($private.TrimEnd('\') + '\').StartsWith($repo, [StringComparison]::OrdinalIgnoreCase)) {
    throw 'Private directory must be outside the checkout'
  }
  $envFile = Join-Path $private 'neon.env'
  $db = @{}
  foreach ($line in Get-Content -LiteralPath $envFile -Encoding UTF8) {
    if ($line -match '^\s*(#|$)') { continue }
    if ($line -notmatch '^([A-Z_]+)=(.*)$' -or $db.ContainsKey($Matches[1])) { throw 'Invalid env file' }
    $db[$Matches[1]] = $Matches[2]
  }
  if ($db.POSTGRES_HOST -notmatch '^ep-(?![^.]*-pooler\.)[a-z0-9-]+(?:\.c-\d+)?\.us-east-1\.aws\.neon\.tech$' -or
      $db.POSTGRES_DB -cne 'trasu' -or $db.POSTGRES_PORT -cne '5432' -or
      $db.POSTGRES_SSL -cne 'verify-full' -or !$db.POSTGRES_USER -or
      !$db.POSTGRES_PASSWORD -or $db.POSTGRES_PASSWORD -match '\?(sslmode|channel_binding)=') {
    throw 'Invalid direct Neon configuration'
  }
  $ctx = Invoke-BackupDocker 'context-name' @('context', 'show')
  $endpoint = Invoke-BackupDocker 'context-endpoint' @('context', 'inspect', "$ctx", '--format', '{{.Endpoints.docker.Host}}')
  if ($endpoint -notlike 'npipe://*' -or $env:DOCKER_HOST -or $env:DOCKER_CONTEXT) {
    throw 'Use the local Docker Desktop context without overrides'
  }
  $backupRoot = Join-Path $private 'backups'
  [void][IO.Directory]::CreateDirectory($backupRoot)
  $lock = [IO.File]::Open((Join-Path $backupRoot 'backup.lock'), 'OpenOrCreate', 'Write', 'None')
  $ca = Join-Path $private ('backup-roots-' + [Guid]::NewGuid().ToString('N') + '.pem')
  $roots = @(Get-ChildItem Cert:\LocalMachine\Root)
  if (!$roots.Count) { throw 'Windows trust store empty' }
  $pem = foreach ($root in $roots) {
    '-----BEGIN CERTIFICATE-----'
    [Convert]::ToBase64String($root.RawData, [Base64FormattingOptions]::InsertLineBreaks)
    '-----END CERTIFICATE-----'
  }
  [IO.File]::WriteAllLines($ca, [string[]]$pem, [Text.Encoding]::ASCII)
  $map = @{ PGHOST = 'POSTGRES_HOST'; PGPORT = 'POSTGRES_PORT'; PGDATABASE = 'POSTGRES_DB'
    PGUSER = 'POSTGRES_USER'; PGPASSWORD = 'POSTGRES_PASSWORD' }
  $argsForPg = @('run', '--pull', 'never', '--rm',
    '--mount', "type=bind,src=$ca,dst=/run/trasu-roots.pem,readonly",
    '-e', 'PGSSLMODE=verify-full', '-e', 'PGSSLROOTCERT=/run/trasu-roots.pem',
    '-e', 'PGCHANNELBINDING=require', '-e', 'PGCONNECT_TIMEOUT=15')
  foreach ($key in $map.Keys) {
    $previous[$key] = [Environment]::GetEnvironmentVariable($key, 'Process')
    [Environment]::SetEnvironmentVariable($key, $db[$map[$key]], 'Process')
    $argsForPg += @('-e', $key)
  }
  $stage = 'migration gate'
  $check = 'BEGIN READ ONLY; SELECT current_setting(''server_version_num''),count(*) FROM public.migrations; ROLLBACK;'
  $result = Invoke-BackupDocker 'migration gate' ($argsForPg + @('--entrypoint', 'psql', 'postgres:17',
    '-X', '-w', '-qAt', '-v', 'ON_ERROR_STOP=1', '-c', $check))
  if ("$result" -notmatch '^17[0-9]{4}\|([0-9]+)$' -or [int]$Matches[1] -lt 5) {
    throw 'Expected an initialized PostgreSQL 17 database'
  }
  $name = $Kind.ToLowerInvariant() + '-' + [DateTime]::UtcNow.ToString('yyyyMMddTHHmmssfffZ') +
    '-' + [Guid]::NewGuid().ToString('N')
  $partial = Join-Path $backupRoot ($name + '.partial')
  [void][IO.Directory]::CreateDirectory($partial)
  $stage = 'dump'
  [void](Invoke-BackupDocker 'dump' ($argsForPg + @('--mount', "type=bind,src=$partial,dst=/backup",
    '--entrypoint', 'pg_dump', 'postgres:17', '--no-password', '--format=custom', '--no-owner',
    '--no-privileges', '--lock-wait-timeout=15s', '--file=/backup/trasu.dump')))
  $stage = 'archive integrity'
  $archive = Join-Path $partial 'trasu.dump'
  if (!(Test-Path -LiteralPath $archive -PathType Leaf) -or (Get-Item -LiteralPath $archive).Length -eq 0) {
    throw 'Archive empty or missing'
  }
  [void](Invoke-BackupDocker 'archive inventory' @('run', '--pull', 'never', '--rm', '--network', 'none',
    '--mount', "type=bind,src=$partial,dst=/backup,readonly", '--entrypoint', 'pg_restore', 'postgres:17',
    '--list', '/backup/trasu.dump'))
  $hash = (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash
  [IO.File]::WriteAllText((Join-Path $partial 'trasu.dump.sha256'), $hash + "`n", [Text.Encoding]::ASCII)
  [IO.Directory]::Move($partial, (Join-Path $backupRoot $name))
  "Backup verified: $name"
} catch {
  [Console]::Error.WriteLine("Backup failed during $stage. Prior backups retained. Inspect locally.")
  exit 1
} finally {
  foreach ($key in $previous.Keys) { [Environment]::SetEnvironmentVariable($key, $previous[$key], 'Process') }
  if ($ca -and (Test-Path -LiteralPath $ca)) { Remove-Item -LiteralPath $ca -ErrorAction SilentlyContinue }
  if ($lock) { $lock.Dispose() }
}
