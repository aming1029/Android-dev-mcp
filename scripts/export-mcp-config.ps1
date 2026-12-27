$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
$ProjectRoot = Split-Path -Parent $PSScriptRoot
$Node = (Get-Command node.exe -ErrorAction Stop).Source
$Environment = [ordered]@{}
$Adb = $env:ANDROID_MCP_ADB
if (-not $Adb) {
    $Sdk = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } elseif ($env:ANDROID_SDK_ROOT) { $env:ANDROID_SDK_ROOT } else { '' }
    if ($Sdk -and (Test-Path -LiteralPath (Join-Path $Sdk 'platform-tools/adb.exe'))) { $Adb = Join-Path $Sdk 'platform-tools/adb.exe' }
    else { $AdbCommand = Get-Command adb.exe -ErrorAction SilentlyContinue; if ($AdbCommand) { $Adb = $AdbCommand.Source } }
}
if ($Adb) { $Environment['ANDROID_MCP_ADB'] = $Adb }
$Scrcpy = $env:ANDROID_MCP_SCRCPY
if (-not $Scrcpy -and (Test-Path -LiteralPath (Join-Path $ProjectRoot 'tools/scrcpy/scrcpy.exe'))) { $Scrcpy = Join-Path $ProjectRoot 'tools/scrcpy/scrcpy.exe' }
if (-not $Scrcpy) { $ScrcpyCommand = Get-Command scrcpy.exe -ErrorAction SilentlyContinue; if ($ScrcpyCommand) { $Scrcpy = $ScrcpyCommand.Source } }
if ($Scrcpy) { $Environment['ANDROID_MCP_SCRCPY'] = $Scrcpy }
$Configuration = [ordered]@{ mcpServers = [ordered]@{ 'android-dev' = [ordered]@{ command=$Node; args=@((Join-Path $ProjectRoot 'dist/server.js')); env=$Environment } } }
$Configuration | ConvertTo-Json -Depth 10
