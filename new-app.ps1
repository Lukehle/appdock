# Scaffold a new app from the template (Windows dev machines).
#   .\new-app.ps1 "Ops HUD" C:\apps\ops-hud
# The Mac .app bundle is generated later on the Mac via shell/mac/make-app.sh.
param(
  [Parameter(Mandatory)][string]$Name,
  [Parameter(Mandatory)][string]$Target
)
$ErrorActionPreference = 'Stop'
$Here = Split-Path -Parent $MyInvocation.MyCommand.Path
$Slug = ($Name.ToLower() -replace ' ', '-') -replace '[^a-z0-9-]', ''

if (Test-Path $Target) { throw "refusing: $Target already exists" }
Copy-Item (Join-Path $Here 'template') $Target -Recurse
New-Item -ItemType Directory -Force (Join-Path $Target 'gates') | Out-Null
Copy-Item (Join-Path $Here 'gates\check-contrast.mjs') (Join-Path $Target 'gates')

foreach ($f in @('config\config.sample.json', 'package.json')) {
    $p = Join-Path $Target $f
    (Get-Content $p -Raw) -replace 'appdock-app', $Slug | Set-Content $p -Encoding utf8 -NoNewline
}
$idx = Join-Path $Target 'web\index.html'
(Get-Content $idx -Raw) -replace 'appdock app', $Name | Set-Content $idx -Encoding utf8 -NoNewline
$pkg = Join-Path $Target 'package.json'
(Get-Content $pkg -Raw) -replace [regex]::Escape('node ../gates/check-contrast.mjs'), 'node gates/check-contrast.mjs' | Set-Content $pkg -Encoding utf8 -NoNewline

Push-Location $Target
git init -q; git add -A; git -c core.safecrlf=false commit -q -m "chore: scaffold $Name from appdock template"
Pop-Location

Write-Output "created: $Target"
Write-Output "next:    cd $Target; npm test    (27 tests should pass before you write a line)"
