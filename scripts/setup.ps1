param([switch]$SkipScrcpy)
$ErrorActionPreference = 'Stop'
$ProjectRoot = Split-Path -Parent $PSScriptRoot
Push-Location $ProjectRoot
try {
    & npm.cmd ci --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) { throw 'Dependency installation failed' }
    & npm.cmd run build
    if ($LASTEXITCODE -ne 0) { throw 'TypeScript build failed' }
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'build-helper.ps1')
    if ($LASTEXITCODE -ne 0) { throw 'Companion build failed' }
    if (-not $SkipScrcpy) {
        & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'setup-scrcpy.ps1')
        if ($LASTEXITCODE -ne 0) { throw 'scrcpy setup failed' }
    }
    Write-Output 'Ready. Use the MCP configurations in examples/.'
} finally { Pop-Location }
