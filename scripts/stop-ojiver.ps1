param(
  [switch]$StopDocker
)

$ErrorActionPreference = "Continue"
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
Set-Location $RepoRoot

Write-Host "=== Stopping Ojiver ===" -ForegroundColor Cyan

foreach ($port in @(3000, 4000)) {
  $conns = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
  foreach ($c in $conns) {
    if ($c.OwningProcess -gt 0) {
      Write-Host "Stopping process $($c.OwningProcess) on port $port..."
      Stop-Process -Id $c.OwningProcess -Force -ErrorAction SilentlyContinue
    }
  }
}

docker compose --profile quick-tunnel --profile named-tunnel down
if ($StopDocker) {
  Write-Host "Stopping Docker Desktop..."
  Get-Process -Name "Docker Desktop" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
  if (Get-Command wsl -ErrorAction SilentlyContinue) {
    wsl --shutdown
  }
}
Write-Host "Ojiver stopped. (PostgreSQL data volume ojiver_pgdata is preserved.)" -ForegroundColor Green
