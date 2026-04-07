param(
  [string]$SqlHost = $env:SQLSERVER_HOST,
  [int]$SqlPort = $(if ($env:SQLSERVER_PORT) { [int]$env:SQLSERVER_PORT } else { 1433 }),
  [string]$DatabaseName = $env:SQLSERVER_DATABASE,
  [string]$Username = $env:SQLSERVER_USER,
  [string]$Password = $env:SQLSERVER_PASSWORD,
  [switch]$UseIntegratedSecurity = $(if ($env:SQLSERVER_USE_INTEGRATED_SECURITY -match '^(1|true|yes)$') { $true } else { $false }),
  [switch]$Encrypt = $(if ($env:SQLSERVER_ENCRYPT -match '^(1|true|yes)$') { $true } else { $false }),
  [switch]$TrustServerCertificate = $(if ($env:SQLSERVER_TRUST_SERVER_CERTIFICATE -match '^(1|true|yes)$') { $true } else { $false }),
  [int]$ConnectTimeoutSeconds = 15,
  [switch]$SkipSeed
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$scriptRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$driver = Join-Path $scriptRoot 'sqlserver-driver.ps1'
$schemaFile = Join-Path $scriptRoot '..\db\sqlserver\schema.sql'
$seedFile = Join-Path $scriptRoot '..\db\sqlserver\seed.sql'

if ([string]::IsNullOrWhiteSpace($SqlHost)) {
  $SqlHost = '127.0.0.1'
}

if ([string]::IsNullOrWhiteSpace($DatabaseName)) {
  $DatabaseName = 'attendance_management'
}

$commonArgs = @{
  SqlHost = $SqlHost
  SqlPort = $SqlPort
  DatabaseName = $DatabaseName
  ConnectTimeoutSeconds = $ConnectTimeoutSeconds
}

if ($UseIntegratedSecurity.IsPresent) {
  $commonArgs.UseIntegratedSecurity = $true
} else {
  $commonArgs.Username = $Username
  $commonArgs.Password = $Password
}

if ($Encrypt.IsPresent) {
  $commonArgs.Encrypt = $true
}

if ($TrustServerCertificate.IsPresent) {
  $commonArgs.TrustServerCertificate = $true
}

& $driver -Action 'ensure-db' @commonArgs
& $driver -Action 'run-sql-file' -SqlFile $schemaFile @commonArgs

if (-not $SkipSeed.IsPresent) {
  & $driver -Action 'run-sql-file' -SqlFile $seedFile @commonArgs
}

Write-Host "SQL Server init completed for ${DatabaseName} on ${SqlHost}:${SqlPort}"
