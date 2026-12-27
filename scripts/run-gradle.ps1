param([Parameter(Mandatory=$true)][string]$ProjectDirectory,[Parameter(Mandatory=$true)][string]$TasksBase64)
$ErrorActionPreference = 'Stop'
$TaskArguments = @([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($TasksBase64)) | ConvertFrom-Json)
foreach ($TaskArgument in $TaskArguments) { if ($TaskArgument -notmatch '^[-\w:./\\=,+@]+$') { throw 'Invalid Gradle argument' } }
$Wrapper = Join-Path $ProjectDirectory 'gradlew.bat'
if (-not $env:JAVA_HOME -and (Test-Path D:/SDK/java-11/bin/java.exe)) { $env:JAVA_HOME = 'D:/SDK/java-11' }
Push-Location $ProjectDirectory
try { & $Wrapper @TaskArguments --console=plain; exit $LASTEXITCODE } finally { Pop-Location }
