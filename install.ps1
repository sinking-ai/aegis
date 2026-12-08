$ErrorActionPreference = "Stop"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Error "[aegis] Node.js >= 20 is required."
  exit 1
}

Write-Host "[aegis] Running offline installation from: $ScriptDir"
& node (Join-Path $ScriptDir "bin\aegis.mjs") install-global @args
Write-Host "[aegis] Done. Add $env:USERPROFILE\.local\bin to your PATH if needed, then run: aegis doctor"
