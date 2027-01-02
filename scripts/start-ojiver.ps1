param(
  [switch]$Headless,
  [switch]$SkipGitPublish,
  [int]$DockerWaitSeconds = 120
)

$ErrorActionPreference = "Continue"
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
Set-Location $RepoRoot

# Load .env from repo root if present (without overriding existing env vars)
$DotEnvPath = Join-Path $RepoRoot ".env"
if (Test-Path $DotEnvPath) {
  Get-Content $DotEnvPath | ForEach-Object {
    $line = $_.Trim()
    if (-not $line -or $line.StartsWith("#")) { return }
    $eqIdx = $line.IndexOf("=")
    if ($eqIdx -gt 0) {
      $key = $line.Substring(0, $eqIdx).Trim()
      $val = $line.Substring($eqIdx + 1).Trim().Trim('"').Trim("'")
      if ($key -and -not (Test-Path "Env:$key")) {
        Set-Item -Path "Env:$key" -Value $val
      } elseif ($key -and -not (Get-Item "Env:$key").Value -and $val) {
        Set-Item -Path "Env:$key" -Value $val
      }
    }
  }
}

Write-Host "=== Ojiver One-Click Setup & Launcher ===" -ForegroundColor Cyan

# 1. Ensure Docker Desktop / Engine is running (auto-start if needed)
Write-Host "[1/6] Checking Docker Engine..."
cmd /c "docker info >nul 2>&1"
if ($LASTEXITCODE -ne 0) {
  $dockerService = Get-Service -Name "com.docker.service" -ErrorAction SilentlyContinue
  if ($dockerService -and $dockerService.Status -ne "Running") {
    Start-Service -Name "com.docker.service" -ErrorAction SilentlyContinue
  }

  $dockerDesktopRunning = Get-Process -Name "Docker Desktop" -ErrorAction SilentlyContinue
  if (-not $dockerDesktopRunning) {
    $dockerDesktopExe = @(
      "$env:ProgramFiles\Docker\Docker\Docker Desktop.exe",
      "$env:LocalAppData\Docker\Docker Desktop.exe"
    ) | Where-Object { Test-Path $_ } | Select-Object -First 1

    if ($dockerDesktopExe) {
      Write-Host "Docker Engine is not running. Starting Docker Desktop automatically..." -ForegroundColor Yellow
      Start-Process $dockerDesktopExe | Out-Null
    } else {
      Write-Error "Docker Engine is not running and Docker Desktop.exe was not found."
      exit 1
    }
  } else {
    Write-Host "Docker Desktop is starting; waiting for Docker Engine..." -ForegroundColor Yellow
  }

  $dockerReady = $false
  for ($i = 0; $i -lt $DockerWaitSeconds; $i += 3) {
    Start-Sleep -Seconds 3
    cmd /c "docker info >nul 2>&1"
    if ($LASTEXITCODE -eq 0) {
      $dockerReady = $true
      break
    }
  }

  if (-not $dockerReady) {
    Write-Error "Docker Engine did not become ready within ${DockerWaitSeconds}s."
    exit 1
  }
  Write-Host "Docker Engine is ready." -ForegroundColor Green
}

# 2. Build Ubuntu DinD image if missing
cmd /c "docker image inspect ojiver/ubuntu-dind:0.1.0-poc >nul 2>&1"
if ($LASTEXITCODE -ne 0) {
  Write-Host "[2/6] Building ojiver/ubuntu-dind:0.1.0-poc image (first-time setup)..."
  docker build -t ojiver/ubuntu-dind:0.1.0-poc .\images\ubuntu-dind
  if ($LASTEXITCODE -ne 0) { exit 1 }
} else {
  Write-Host "[2/6] Ubuntu DinD image already present."
}

# 3. Start Postgres, Caddy, and Cloudflare Tunnel (Named Tunnel if token is set, else Quick Tunnel)
$useNamedTunnel = -not [string]::IsNullOrWhiteSpace($env:CLOUDFLARE_TUNNEL_TOKEN)
if ($useNamedTunnel) {
  Write-Host "[3/6] Starting Postgres, Caddy gateway, and Cloudflare Named Tunnel..."
  docker compose --profile named-tunnel up -d
} else {
  Write-Host "[3/6] Starting Postgres, Caddy gateway, and Cloudflare Quick Tunnel..."
  docker compose --profile quick-tunnel up -d
}
if ($LASTEXITCODE -ne 0) { exit 1 }

# 4. Stop any existing Backend (4000) / Frontend (3000) before rebuilding
foreach ($port in @(4000, 3000)) {
  $conns = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
  foreach ($c in $conns) {
    if ($c.OwningProcess -gt 0) {
      Write-Host "Stopping existing process $($c.OwningProcess) on port $port..."
      Stop-Process -Id $c.OwningProcess -Force -ErrorAction SilentlyContinue
    }
  }
}

# 5. Install dependencies (if missing) & always build backend and frontend
Write-Host "[4/6] Building backend..."
Push-Location (Join-Path $RepoRoot "backend")
if (-not (Test-Path "node_modules")) {
  npm install
  if ($LASTEXITCODE -ne 0) { exit 1 }
}
npm run build
if ($LASTEXITCODE -ne 0) { exit 1 }
Pop-Location

Write-Host "[5/6] Building frontend..."
Push-Location (Join-Path $RepoRoot "frontend")
if (-not (Test-Path "node_modules")) {
  npm install
  if ($LASTEXITCODE -ne 0) { exit 1 }
}
npm run build
if ($LASTEXITCODE -ne 0) { exit 1 }
Pop-Location

# 6. Start Backend (4000) and Frontend (3000) in the background (no extra terminal tabs)
function Test-PortOpen([int]$Port) {
  $client = New-Object System.Net.Sockets.TcpClient
  try {
    $client.Connect("127.0.0.1", $Port)
    return $true
  } catch {
    return $false
  } finally {
    $client.Dispose()
  }
}

$LogDir = Join-Path $RepoRoot "logs"
if (-not (Test-Path $LogDir)) {
  New-Item -ItemType Directory -Path $LogDir -Force | Out-Null
}

Write-Host "[6/6] Starting Ojiver Backend (:4000) and Frontend (:3000) in background..."
$backendOut = Join-Path $LogDir "backend.log"
$backendErr = Join-Path $LogDir "backend.err.log"
$backendCmd = "Set-Location '$RepoRoot\backend'; if (-not `$env:OJIVER_BOOTSTRAP_ADMIN_EMAIL) { `$env:OJIVER_BOOTSTRAP_ADMIN_EMAIL='admin@ojiver.local' }; if (-not `$env:OJIVER_BOOTSTRAP_ADMIN_PASSWORD) { `$env:OJIVER_BOOTSTRAP_ADMIN_PASSWORD='ChangeMe123!' }; npm start"
Start-Process powershell -ArgumentList "-NoProfile", "-Command", $backendCmd `
  -WindowStyle Hidden -RedirectStandardOutput $backendOut -RedirectStandardError $backendErr | Out-Null

$frontendOut = Join-Path $LogDir "frontend.log"
$frontendErr = Join-Path $LogDir "frontend.err.log"
$frontendCmd = "Set-Location '$RepoRoot\frontend'; npm start"
Start-Process powershell -ArgumentList "-NoProfile", "-Command", $frontendCmd `
  -WindowStyle Hidden -RedirectStandardOutput $frontendOut -RedirectStandardError $frontendErr | Out-Null

Write-Host "Waiting for Ojiver API & Frontend health..."
for ($i = 0; $i -lt 30; $i++) {
  if ((Test-PortOpen 4000) -and (Test-PortOpen 3000)) { break }
  Start-Sleep -Seconds 1
}

# Resolve public tunnel URL
$tunnelUrl = $null
if ($useNamedTunnel) {
  if (-not [string]::IsNullOrWhiteSpace($env:OJIVER_PUBLIC_BASE_URL)) {
    $tunnelUrl = $env:OJIVER_PUBLIC_BASE_URL.TrimEnd("/")
  }
} else {
  for ($i = 0; $i -lt 15; $i++) {
    $logs = docker logs ojiver-cloudflared-quick 2>&1 | Out-String
    $matches = [regex]::Matches($logs, 'https://[a-z0-9.-]+\.trycloudflare\.com')
    if ($matches.Count -gt 0) {
      $tunnelUrl = $matches[$matches.Count - 1].Value
      break
    }
    Start-Sleep -Seconds 1
  }
}

Write-Host ""
Write-Host "=== Ojiver is Running ===" -ForegroundColor Green
Write-Host "Local UI (direct):      http://localhost:3000"
Write-Host "Local Gateway:          http://127.0.0.1:18080"
if ($tunnelUrl) {
  Write-Host "Remote Tunnel URL:      $tunnelUrl" -ForegroundColor Yellow
} else {
  Write-Host "Remote Tunnel URL:      (still initializing; check docker logs ojiver-cloudflared-quick)"
}
Write-Host "Default Admin Login:    admin@ojiver.local / ChangeMe123!"
Write-Host "To stop Ojiver later:   run stop-ojiver.bat"
Write-Host ""

if ($tunnelUrl -and -not $SkipGitPublish) {
  $tunnelRepoUrl = if (-not [string]::IsNullOrWhiteSpace($env:OJIVER_TUNNEL_REPO_URL)) {
    $env:OJIVER_TUNNEL_REPO_URL.Trim()
  } else {
    "https://github.com/ojix-admin/OJIX_DevServer.git"
  }
  $tunnelRepoDir = Join-Path $RepoRoot ".tunnel-repo"

  if (-not (Test-Path (Join-Path $tunnelRepoDir ".git"))) {
    Write-Host "Cloning tunnel status repository ($tunnelRepoUrl)..."
    git clone $tunnelRepoUrl $tunnelRepoDir 2>$null
  } else {
    git -C $tunnelRepoDir fetch origin 2>$null
    $headRef = git -C $tunnelRepoDir symbolic-ref --quiet refs/remotes/origin/HEAD 2>$null
    if ($headRef) {
      git -C $tunnelRepoDir reset --hard $headRef 2>$null | Out-Null
    } else {
      git -C $tunnelRepoDir pull --ff-only 2>$null | Out-Null
    }
  }

  if (Test-Path (Join-Path $tunnelRepoDir ".git")) {
    $readmePath = Join-Path $tunnelRepoDir "README.md"
    $updatedAt = Get-Date -Format "yyyy-MM-dd HH:mm:ss zzz"
    $content = @(
      "# OJIX DevServer"
      ""
      "Latest live Cloudflare Tunnel URL:"
      ""
      "- **Open Ojiver:** [$tunnelUrl]($tunnelUrl)"
      "- **Updated:** $updatedAt"
    ) -join "`n"
    Set-Content -Path $readmePath -Value $content -Encoding utf8

    $changed = git -C $tunnelRepoDir status --porcelain -- "README.md" 2>$null
    if ($changed) {
      Write-Host "Publishing latest tunnel URL to $tunnelRepoUrl (README.md)..."
      git -C $tunnelRepoDir add -- "README.md" 2>$null
      git -C $tunnelRepoDir commit -m "chore: update latest tunnel URL" -- "README.md" 2>$null
      if ($LASTEXITCODE -eq 0) {
        git -C $tunnelRepoDir push origin HEAD 2>$null
        if ($LASTEXITCODE -eq 0) {
          Write-Host "Published README.md to $tunnelRepoUrl." -ForegroundColor Green
        } else {
          Write-Warning "Committed README.md locally, but git push to $tunnelRepoUrl failed (check network/credentials)."
        }
      }
    }
  } else {
    Write-Warning "Could not initialize local clone for $tunnelRepoUrl."
  }
}

if (-not $Headless) {
  if ($tunnelUrl) {
    Start-Process $tunnelUrl
  } else {
    Start-Process "http://localhost:3000"
  }
}
