#Requires -Version 5.1
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [string]$PrivateDirectory,
  [DayOfWeek]$Day = 'Sunday',
  [datetime]$At = [datetime]::Today.AddHours(19)
)

$ErrorActionPreference = 'Stop'
$private = (Resolve-Path -LiteralPath $PrivateDirectory).Path
$script = Join-Path $PSScriptRoot 'backup-windows.ps1'
$arguments = '-NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -File "{0}" -PrivateDirectory "{1}" -Kind Weekly -Execute' -f $script, $private
$action = New-ScheduledTaskAction -Execute (Join-Path $PSHOME 'powershell.exe') -Argument $arguments
$trigger = New-ScheduledTaskTrigger -Weekly -WeeksInterval 1 -DaysOfWeek $Day -At $At
$settings = New-ScheduledTaskSettingsSet -Disable -StartWhenAvailable -MultipleInstances IgnoreNew `
  -ExecutionTimeLimit (New-TimeSpan -Minutes 20)
$user = [Security.Principal.WindowsIdentity]::GetCurrent().Name
$principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
New-ScheduledTask -Action $action -Trigger $trigger -Settings $settings -Principal $principal `
  -Description 'TRASU verified weekly backup. Keep disabled until the database is initialized and operation is authorized.'
