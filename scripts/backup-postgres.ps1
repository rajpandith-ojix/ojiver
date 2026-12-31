param(
  [string]$BackupDir = ".\backups"
)

if (-not (Test-Path $BackupDir)) {
  New-Item -ItemType Directory -Path $BackupDir | Out-Null
}

$timestamp = Get-Date -Format "yyyyMMdd-HHmmss"
$outFile = Join-Path $BackupDir "ojiver-pg-$timestamp.sql"

docker exec ojiver-postgres pg_dump -U ojiver -d ojiver > $outFile
if ($LASTEXITCODE -ne 0) {
  Write-Error "Postgres backup failed."
  exit 1
}

Write-Output "Backup saved to $outFile"
