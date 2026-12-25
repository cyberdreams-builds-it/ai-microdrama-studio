# AI Microdrama Studio — One-Click Desktop Launcher
# Starts the local Next.js server (if not already running on port 3000)
# and opens the studio in a standalone desktop app window.

$ErrorActionPreference = "SilentlyContinue"
$StudioDir = Split-Path -Parent $PSScriptRoot
$Port = 3000
$AppUrl = "http://localhost:$Port"

function Test-StudioPort {
  param([int]$TargetPort)
  try {
    $client = New-Object System.Net.Sockets.TcpClient
    $iar = $client.BeginConnect("127.0.0.1", $TargetPort, $null, $null)
    $connected = $iar.AsyncWaitHandle.WaitOne(350, $false)
    if ($connected -and $client.Connected) {
      $client.EndConnect($iar) | Out-Null
      $client.Close()
      return $true
    }
    $client.Close()
    return $false
  } catch {
    return $false
  }
}

function Open-StudioWindow {
  param([string]$Url)

  # Prefer chromeless standalone desktop app window via Edge or Chrome
  $edgeCandidates = @(
    "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
    "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
    "$env:LocalAppData\Microsoft\Edge\Application\msedge.exe"
  )
  foreach ($edge in $edgeCandidates) {
    if (Test-Path $edge) {
      Start-Process -FilePath $edge -ArgumentList "--app=$Url"
      return
    }
  }

  $chromeCandidates = @(
    "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
    "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
    "$env:LocalAppData\Google\Chrome\Application\chrome.exe"
  )
  foreach ($chrome in $chromeCandidates) {
    if (Test-Path $chrome) {
      Start-Process -FilePath $chrome -ArgumentList "--app=$Url"
      return
    }
  }

  # Fallback to default browser
  Start-Process $Url
}

if (Test-StudioPort -TargetPort $Port) {
  Open-StudioWindow -Url $AppUrl
  exit 0
}

# Start Next.js Studio server in a minimized taskbar window so the user can stop it anytime
$serverCmd = "title AI Microdrama Studio Server (Close to stop) && cd /d `"$StudioDir`" && npm run dev"
Start-Process -FilePath "cmd.exe" -ArgumentList "/c $serverCmd" -WindowStyle Minimized -WorkingDirectory $StudioDir

# Wait up to 25 seconds for port 3000 to accept connections
$maxAttempts = 50
for ($i = 0; $i -lt $maxAttempts; $i++) {
  if (Test-StudioPort -TargetPort $Port) {
    Start-Sleep -Milliseconds 300
    Open-StudioWindow -Url $AppUrl
    exit 0
  }
  Start-Sleep -Milliseconds 500
}

# Open even if cold compile is still finishing
Open-StudioWindow -Url $AppUrl
