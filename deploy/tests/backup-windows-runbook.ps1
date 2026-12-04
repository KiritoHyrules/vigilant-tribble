#Requires -Version 5.1
param([Parameter(Mandatory = $true)][string]$ScratchRoot)

$ErrorActionPreference = 'Stop'
$repo = Join-Path $PSScriptRoot '..\..'
$oldProfile = $env:USERPROFILE
$oldLocal = $env:LOCALAPPDATA
try {
  $env:USERPROFILE = Join-Path $ScratchRoot ([Guid]::NewGuid().ToString('N'))
  $env:LOCALAPPDATA = Join-Path $env:USERPROFILE 'AppData\Local'
  $prepared = Join-Path $env:LOCALAPPDATA 'TRASU\private'
  [void][IO.Directory]::CreateDirectory($prepared)
  $doc = [IO.File]::ReadAllText((Join-Path $repo 'docs\deployment-windows.md'))
  $blocks = @([regex]::Matches($doc, '(?ms)^```powershell\r?\n(.*?)^```') |
    Where-Object { $_.Groups[1].Value -match 'backup-windows-task\.ps1' })
  if ($blocks.Count -ne 1) { throw 'Expected one task preparation example' }
  function Get-Content { throw 'Unexpected credential read' }
  function docker { throw 'Unexpected Docker invocation' }
  function Register-ScheduledTask { throw 'Unexpected task registration' }
  function Enable-ScheduledTask { throw 'Unexpected task enablement' }
  Push-Location $repo
  try {
    $result = @(& ([scriptblock]::Create($blocks[0].Groups[1].Value)))
  } finally { Pop-Location }
  if ($result.Count -ne 2 -or
      $result[0] -cne 'Backup plan only: Weekly; no credentials read, no connection, no task registration.' -or
      $result[1].Enabled -ne $false -or $result[1].MultipleInstances -ne 'IgnoreNew' -or
      @(Get-ChildItem -LiteralPath $prepared -Force).Count -ne 0) {
    throw 'Expected a side-effect-free plan and a disabled IgnoreNew task'
  }
  'PASS: runbook prepares a disabled task without reading credentials or registering it.'
} finally {
  $env:USERPROFILE = $oldProfile
  $env:LOCALAPPDATA = $oldLocal
}
