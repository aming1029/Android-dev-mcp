param([switch]$Offline)
$ErrorActionPreference = 'Stop'
$ProjectRoot = Split-Path -Parent $PSScriptRoot
$Package = Get-Content -LiteralPath (Join-Path $ProjectRoot 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$Version = $Package.version
if ($Version -notmatch '^\d+\.\d+\.\d+$') { throw 'Expected a numeric release version' }
$Platform = & node -p process.platform
$Architecture = & node -p process.arch
if ($LASTEXITCODE -ne 0 -or $Platform -ne 'win32' -or $Architecture -ne 'x64') { throw 'The runtime archive must be assembled on Windows x64' }
$ReleaseRoot = Join-Path $ProjectRoot ('artifacts/releases/v' + $Version + '-' + [guid]::NewGuid().ToString('N'))
$RuntimeName = 'Android-dev-mcp-v' + $Version + '-win-x64'
$Runtime = Join-Path $ReleaseRoot $RuntimeName
$null = New-Item -ItemType Directory -Path $Runtime -Force
$Utf8 = New-Object System.Text.UTF8Encoding($false)

function Copy-ReleaseFile {
    param([string]$RelativePath)
    $Source = Join-Path $ProjectRoot $RelativePath
    if (-not (Test-Path -LiteralPath $Source -PathType Leaf)) { throw "Release input missing $RelativePath" }
    $Target = Join-Path $Runtime $RelativePath
    $null = New-Item -ItemType Directory -Path (Split-Path -Parent $Target) -Force
    Copy-Item -LiteralPath $Source -Destination $Target
}

# Explicit inputs keep device credentials, signing keys and local reports outside the archive.
foreach ($RelativePath in @('package.json','package-lock.json','README.md','ROADMAP.md','VERIFICATION.md','scripts/run-gradle.ps1','scripts/setup-scrcpy.ps1','scripts/export-mcp-config.ps1','examples/sample-regression.json','android/build/android-dev-helper.apk')) {
    Copy-ReleaseFile $RelativePath
}
if (-not (Test-Path -LiteralPath (Join-Path $ProjectRoot 'dist/server.js'))) { throw 'Build the server before packaging' }
Copy-Item -LiteralPath (Join-Path $ProjectRoot 'dist') -Destination (Join-Path $Runtime 'dist') -Recurse
Push-Location $Runtime
try {
    $InstallArguments = @('ci','--omit=dev','--ignore-scripts','--no-audit','--no-fund')
    if ($Offline) { $InstallArguments += '--offline' }
    & npm.cmd @InstallArguments
    if ($LASTEXITCODE -ne 0) { throw 'Production dependency installation failed' }
} finally { Pop-Location }

# Only runtime commands are offered in the distributed package. The source archive supports development.
$RuntimePackage = Get-Content -LiteralPath (Join-Path $Runtime 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$RuntimePackage.scripts = [ordered]@{ start = 'node dist/server.js'; 'setup:scrcpy' = 'powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/setup-scrcpy.ps1'; 'config:mcp' = 'powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/export-mcp-config.ps1' }
[IO.File]::WriteAllText((Join-Path $Runtime 'package.json'), ($RuntimePackage | ConvertTo-Json -Depth 20), $Utf8)
[IO.File]::WriteAllText((Join-Path $Runtime 'start-mcp.cmd'), "@echo off`r`nnode `"%~dp0dist\server.js`" %*`r`n", $Utf8)

Copy-Item -LiteralPath (Join-Path $ProjectRoot 'releases/README-RELEASE.md') -Destination (Join-Path $Runtime 'README-RELEASE.md')

[xml]$AndroidManifest = Get-Content -LiteralPath (Join-Path $ProjectRoot 'android/AndroidManifest.xml') -Raw -Encoding UTF8
$HelperVersion = $AndroidManifest.manifest.GetAttribute('versionName','http://schemas.android.com/apk/res/android')
$HelperCode = $AndroidManifest.manifest.GetAttribute('versionCode','http://schemas.android.com/apk/res/android')
Copy-Item -LiteralPath (Join-Path $ProjectRoot 'android/build/android-dev-helper.apk') -Destination (Join-Path $ReleaseRoot ('android-dev-helper-v' + $HelperVersion + '.apk'))
$SampleApk = Join-Path $ProjectRoot 'examples/sample-app/app/build/outputs/apk/debug/app-debug.apk'
if (-not (Test-Path -LiteralPath $SampleApk)) { throw 'Build the sample app before packaging' }
Copy-Item -LiteralPath $SampleApk -Destination (Join-Path $ReleaseRoot ('android-dev-sample-v' + $Version + '.apk'))
$SourceCommit = (& git -C $ProjectRoot rev-parse HEAD).Trim()
if ($LASTEXITCODE -ne 0) { throw 'Could not identify source commit' }
$Manifest = [ordered]@{ version=$Version; sourceCommit=$SourceCommit; platform='win32'; architecture='x64'; nodeRequirement=$Package.engines.node; helperVersion=$HelperVersion; helperVersionCode=[int]$HelperCode; helperProtocol=2; helperSha256=(Get-FileHash -LiteralPath (Join-Path $ProjectRoot 'android/build/android-dev-helper.apk') -Algorithm SHA256).Hash.ToLowerInvariant(); samplePackage='dev.androidmcp.sample'; packagedAt=[DateTime]::UtcNow.ToString('o'); includesNode=$false; includesAdb=$false; includesScrcpy=$false }
$ManifestJson = $Manifest | ConvertTo-Json -Depth 20
[IO.File]::WriteAllText((Join-Path $Runtime 'release-manifest.json'), $ManifestJson, $Utf8)
[IO.File]::WriteAllText((Join-Path $ReleaseRoot 'release-manifest.json'), $ManifestJson, $Utf8)
Add-Type -AssemblyName System.IO.Compression.FileSystem
$Archive = Join-Path $ReleaseRoot ($RuntimeName + '.zip')
[IO.Compression.ZipFile]::CreateFromDirectory($Runtime,$Archive,[IO.Compression.CompressionLevel]::Optimal,$true)
$Files = @(Get-ChildItem -LiteralPath $ReleaseRoot -File | Sort-Object Name)
$Checksums = @($Files | ForEach-Object { (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant() + '  ' + $_.Name })
[IO.File]::WriteAllText((Join-Path $ReleaseRoot 'SHA256SUMS.txt'), ($Checksums -join "`n") + "`n", $Utf8)
Write-Output "Release artifacts are ready at $ReleaseRoot"
