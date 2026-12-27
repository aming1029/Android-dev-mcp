param([string]$Version = '5.2')
$ErrorActionPreference = 'Stop'
$ProjectRoot = Split-Path -Parent $PSScriptRoot
$Destination = Join-Path $ProjectRoot 'tools/scrcpy'
if (Test-Path (Join-Path $Destination 'scrcpy.exe')) { Write-Output "scrcpy already present at $Destination"; exit 0 }
$Release = Invoke-RestMethod "https://api.github.com/repos/Genymobile/scrcpy/releases/tags/v$Version"
$Asset = @($Release.assets | Where-Object { $_.name -like 'scrcpy-win64-*.zip' })[0]
if (-not $Asset) { throw 'Official Windows x64 scrcpy release not found' }
$Cache = Join-Path $ProjectRoot '.cache'
$null = New-Item -ItemType Directory -Force -Path $Cache
$Archive = Join-Path $Cache $Asset.name
$Expected = if ($Asset.digest -like 'sha256:*') { $Asset.digest.Substring(7) } else {
    $SumAsset = @($Release.assets | Where-Object { $_.name -eq 'SHA256SUMS.txt' })[0]
    $Sums = (Invoke-WebRequest -UseBasicParsing $SumAsset.browser_download_url).Content
    ($Sums -split "`n" | Where-Object { $_ -like "*$($Asset.name)" } | Select-Object -First 1) -replace '\s+.*$',''
}
if ((Test-Path $Archive) -and (Get-Item $Archive).Length -ne $Asset.size) { Move-Item -LiteralPath $Archive -Destination "$Archive.partial" -Force }
if (-not (Test-Path $Archive)) {
    Write-Output "Downloading official scrcpy $Version with resume support"
    & curl.exe --silent --show-error --fail --location --continue-at - --retry 2 --connect-timeout 10 --max-time 1200 -H 'Accept: application/octet-stream' "$($Asset.url)?download=1" --output "$Archive.partial"
    if ($LASTEXITCODE -ne 0) { throw 'Official scrcpy asset download failed. Rerun setup to resume.' }
    Move-Item -LiteralPath "$Archive.partial" -Destination $Archive
}
if (-not $Expected -or (Get-FileHash -LiteralPath $Archive -Algorithm SHA256).Hash.ToLowerInvariant() -ne $Expected.ToLowerInvariant()) { throw 'scrcpy SHA256 verification failed' }
$Expanded = Join-Path $Cache "scrcpy-$Version"
if (-not (Test-Path $Expanded)) { Expand-Archive -LiteralPath $Archive -DestinationPath $Expanded }
$Executable = Get-ChildItem -LiteralPath $Expanded -Filter scrcpy.exe -Recurse | Select-Object -First 1
if (-not $Executable) { throw 'scrcpy executable missing from archive' }
$null = New-Item -ItemType Directory -Force -Path $Destination
Copy-Item -Path (Join-Path $Executable.Directory.FullName '*') -Destination $Destination -Recurse -Force
Write-Output "scrcpy $Version installed at $Destination after SHA256 verification"
