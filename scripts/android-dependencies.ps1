function Get-AndroidBuildDependency {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory=$true)]$Dependency,
        [Parameter(Mandatory=$true)][string]$CacheDirectory,
        [switch]$Offline
    )
    $ErrorActionPreference = 'Stop'
    $Name = [string]$Dependency.file
    $Expected = [string]$Dependency.sha256
    if ($Name -notmatch '^[a-zA-Z0-9][a-zA-Z0-9._-]*$' -or $Expected -notmatch '^[a-fA-F0-9]{64}$') {
        throw 'Invalid Android build dependency metadata'
    }
    $Destination = Join-Path $CacheDirectory $Name
    if (Test-Path -LiteralPath $Destination) {
        if ((Get-FileHash -LiteralPath $Destination -Algorithm SHA256).Hash -ne $Expected) {
            throw "Dependency checksum mismatch for $Name. The existing cache was preserved."
        }
        return $Destination
    }
    if ($Offline) { throw "Offline dependency missing for $Name. Run the normal helper build once to download it." }
    $null = New-Item -ItemType Directory -Force -Path $CacheDirectory
    $Temporary = $Destination + '.' + [guid]::NewGuid().ToString('N') + '.partial'
    try {
        Invoke-WebRequest -UseBasicParsing ([string]$Dependency.url) -OutFile $Temporary -TimeoutSec 30
        if ((Get-FileHash -LiteralPath $Temporary -Algorithm SHA256).Hash -ne $Expected) {
            throw "Dependency checksum mismatch for $Name. The download was rejected."
        }
        Move-Item -LiteralPath $Temporary -Destination $Destination
    } finally {
        if (Test-Path -LiteralPath $Temporary) { Remove-Item -LiteralPath $Temporary -Force }
    }
    return $Destination
}
