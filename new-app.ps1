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

if (-not $Slug) { throw 'refusing: app name produces an empty slug' }
if (-not (Get-Command git -ErrorAction SilentlyContinue)) { throw 'refusing: git is not on PATH' }
& git var GIT_AUTHOR_IDENT *> $null
if ($LASTEXITCODE -ne 0) {
    throw 'refusing before copy: git author identity is not configured (set user.name and user.email)'
}
$FinalTarget = [IO.Path]::GetFullPath($Target)
if (Test-Path -LiteralPath $FinalTarget) { throw "refusing: $FinalTarget already exists" }
$TargetParent = Split-Path -Parent $FinalTarget
New-Item -ItemType Directory -Force $TargetParent | Out-Null
$Target = Join-Path $TargetParent ('.appdock-' + (Split-Path -Leaf $FinalTarget) + '.tmp.' + $PID)
if (Test-Path -LiteralPath $Target) { throw "refusing: staging path already exists: $Target" }

try {
Copy-Item (Join-Path $Here 'template') $Target -Recurse
New-Item -ItemType Directory -Force (Join-Path $Target 'gates') | Out-Null
Copy-Item (Join-Path $Here 'gates\check-contrast.mjs') (Join-Path $Target 'gates')

foreach ($f in @('config\config.sample.json', 'package.json')) {
    $p = Join-Path $Target $f
    $content = (Get-Content $p -Raw) -replace 'appdock-app', $Slug
    [IO.File]::WriteAllText($p, $content, [Text.UTF8Encoding]::new($false))
}
$idx = Join-Path $Target 'web\index.html'
$content = (Get-Content $idx -Raw) -replace 'appdock app', $Name
[IO.File]::WriteAllText($idx, $content, [Text.UTF8Encoding]::new($false))
$pkg = Join-Path $Target 'package.json'
$content = (Get-Content $pkg -Raw) -replace [regex]::Escape('node ../gates/check-contrast.mjs'), 'node gates/check-contrast.mjs'
[IO.File]::WriteAllText($pkg, $content, [Text.UTF8Encoding]::new($false))

Push-Location $Target
try {
    git init -q
    if ($LASTEXITCODE -ne 0) { throw 'git init failed' }
    git add -A
    if ($LASTEXITCODE -ne 0) { throw 'git add failed' }
    git -c core.safecrlf=false commit -q -m "chore: scaffold $Name from appdock template"
    if ($LASTEXITCODE -ne 0) { throw 'git commit failed' }
} finally {
    Pop-Location
}
Move-Item -LiteralPath $Target -Destination $FinalTarget
$Target = $FinalTarget
} catch {
    if (Test-Path -LiteralPath $Target) {
        Remove-Item -LiteralPath $Target -Recurse -Force
    }
    throw
}

Write-Output "created: $Target"
Write-Output "next:    cd $Target; npm test    (29 tests should pass before you write a line)"
