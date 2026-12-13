<#
.SYNOPSIS
  One-line Windows installer for Cursor Buddy (no admin rights required).
.EXAMPLE
  irm https://raw.githubusercontent.com/CosmonautJones/cursor-buddy/main/install.ps1 | iex
#>
[CmdletBinding()]
param(
  [switch]$DownloadOnly,
  [string]$OutDir = $env:TEMP
)

$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

if ($env:OS -ne 'Windows_NT') {
  throw 'Cursor Buddy currently runs on Windows 10 and Windows 11.'
}

$repos = @(
  'CosmonautJones/cursor-buddy',
  'CosmonautJones/cursor-buddy-releases'
)

$headers = @{
  'User-Agent' = 'Cursor-Buddy-Installer'
  'Accept'     = 'application/vnd.github+json'
}

$release = $null
foreach ($repo in $repos) {
  try {
    $r = Invoke-RestMethod -Uri "https://api.github.com/repos/$repo/releases/latest" -Headers $headers
    if ($r -and $r.assets -and ($r.assets | Where-Object { $_.name -like 'Cursor-Buddy-Setup-*.exe' })) {
      $release = $r
      break
    }
  } catch {}
}

if (-not $release) {
  throw 'Could not find a published Cursor Buddy Windows installer on GitHub Releases.'
}

$exeAsset = $release.assets | Where-Object { $_.name -like 'Cursor-Buddy-Setup-*.exe' } | Select-Object -First 1
$ymlAsset = $release.assets | Where-Object { $_.name -eq 'latest.yml' } | Select-Object -First 1

if (-not (Test-Path -LiteralPath $OutDir)) {
  New-Item -ItemType Directory -Path $OutDir -Force | Out-Null
}
$dest = Join-Path $OutDir $exeAsset.name

Write-Host ""
Write-Host "  Cursor Buddy $($release.tag_name)" -ForegroundColor Cyan
Write-Host "  Downloading $($exeAsset.name) ($([Math]::Round($exeAsset.size / 1MB, 1)) MB)..." -ForegroundColor Gray

Invoke-WebRequest -Uri $exeAsset.browser_download_url -OutFile $dest -UseBasicParsing

if ($ymlAsset) {
  $yml = Invoke-RestMethod -Uri $ymlAsset.browser_download_url -UseBasicParsing
  if ($yml -match '(?m)^sha512:\s*([A-Za-z0-9+/=]+)\s*$') {
    $expected = $Matches[1].Trim()
    $sha = [System.Security.Cryptography.SHA512]::Create()
    $stream = [System.IO.File]::OpenRead($dest)
    try {
      $actual = [Convert]::ToBase64String($sha.ComputeHash($stream))
    } finally {
      $stream.Dispose()
      $sha.Dispose()
    }
    if ($actual -ne $expected) {
      Remove-Item -LiteralPath $dest -Force -ErrorAction SilentlyContinue
      throw "SHA-512 checksum mismatch for $($exeAsset.name). Aborting."
    }
    Write-Host "  Verified SHA-512 checksum." -ForegroundColor Green
  }
}

try { Unblock-File -LiteralPath $dest -ErrorAction SilentlyContinue } catch {}

if ($DownloadOnly) {
  Write-Host "  Saved installer to: $dest" -ForegroundColor Green
  return $dest
}

Write-Host "  Launching Cursor Buddy Setup (installs per-user, no admin needed)..." -ForegroundColor Cyan
Start-Process -FilePath $dest
Write-Host "  Done! Once Setup opens, sign in with ChatGPT and hold Ctrl+Alt to talk." -ForegroundColor Green
Write-Host ""
