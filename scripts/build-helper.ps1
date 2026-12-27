param(
    [string]$Sdk = $(if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { 'D:/SDK' }),
    [string]$JavaHome = $(if ($env:JAVA_HOME) { $env:JAVA_HOME } else { 'D:/SDK/java-11' }),
    [switch]$Offline
)
$ErrorActionPreference = 'Stop'
$ProjectRoot = Split-Path -Parent $PSScriptRoot
$Build = Join-Path $ProjectRoot 'android/build'
$Deps = Join-Path $Build 'deps'
$null = New-Item -ItemType Directory -Force -Path $Build,$Deps
$Tools = Get-ChildItem (Join-Path $Sdk 'build-tools') -Directory | Sort-Object { [version]($_.Name -replace '-.*$','') } -Descending | Select-Object -First 1
$Platform = Get-ChildItem (Join-Path $Sdk 'platforms') -Directory | Where-Object Name -Match '^android-\d+$' | Sort-Object { [int]($_.Name -replace 'android-','') } -Descending | Select-Object -First 1
if (-not $Tools -or -not $Platform) { throw 'Android SDK build-tools and platform are required.' }
if (-not (Test-Path (Join-Path $JavaHome 'bin/javac.exe'))) { throw 'Set JAVA_HOME to a JDK 11 or newer installation.' }
$env:JAVA_HOME = $JavaHome
Add-Type -AssemblyName System.IO.Compression.FileSystem
. (Join-Path $PSScriptRoot 'android-dependencies.ps1')
$DependencyLock = Get-Content -LiteralPath (Join-Path $ProjectRoot 'android/dependencies.lock.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$Jars = @()
foreach ($Name in @('api','provider','aidl','shared')) {
    $Dependency = $DependencyLock.dependencies | Where-Object name -eq $Name
    $Archive = Get-AndroidBuildDependency -Dependency $Dependency -CacheDirectory $Deps -Offline:$Offline
    $Expanded = Join-Path $Deps ($Name + '-' + $Dependency.sha256.Substring(0,16))
    if (-not (Test-Path $Expanded)) { [IO.Compression.ZipFile]::ExtractToDirectory($Archive,$Expanded) }
    $Jars += Join-Path $Expanded 'classes.jar'
}
$Annotation = Get-AndroidBuildDependency -Dependency ($DependencyLock.dependencies | Where-Object name -eq 'annotation') -CacheDirectory $Deps -Offline:$Offline
function Invoke-CheckedTool {
    param([string]$Executable,[string[]]$Arguments)
    & $Executable @Arguments
    if ($LASTEXITCODE -ne 0) { throw "Build command failed with exit code $LASTEXITCODE" }
}
$AndroidJar = Join-Path $Platform.FullName 'android.jar'
$Classes = Join-Path $Build 'classes'
$Generated = Join-Path $Build 'generated'
$Dex = Join-Path $Build 'dex'
$null = New-Item -ItemType Directory -Force -Path $Classes,$Generated,$Dex
$Manifest = Join-Path $ProjectRoot 'android/AndroidManifest.xml'
Invoke-CheckedTool (Join-Path $Tools.FullName 'aapt.exe') @('package','-f','-m','-J',$Generated,'-M',$Manifest,'-S',(Join-Path $ProjectRoot 'android/res'),'-I',$AndroidJar,'-F',(Join-Path $Build 'resources.ap_'))
$Sources = @(Get-ChildItem (Join-Path $ProjectRoot 'android/src') -Filter '*.java' -Recurse | ForEach-Object FullName)
$ClassPath = (@($AndroidJar,$Annotation) + $Jars) -join [IO.Path]::PathSeparator
Invoke-CheckedTool (Join-Path $JavaHome 'bin/javac.exe') (@('-encoding','UTF-8','-source','8','-target','8','-Xlint:-options','-classpath',$ClassPath,'-d',$Classes) + $Sources)
$ClassesJar = Join-Path $Build 'helper-classes.jar'
Invoke-CheckedTool (Join-Path $JavaHome 'bin/jar.exe') @('cf',$ClassesJar,'-C',$Classes,'.')
Invoke-CheckedTool (Join-Path $JavaHome 'bin/java.exe') (@('-cp',(Join-Path $Tools.FullName 'lib/d8.jar'),'com.android.tools.r8.D8','--lib',$AndroidJar,'--min-api','26','--output',$Dex,$ClassesJar,$Annotation) + $Jars)
$Unsigned = Join-Path $Build 'unsigned.apk'
Copy-Item -LiteralPath (Join-Path $Build 'resources.ap_') -Destination $Unsigned -Force
Push-Location $Dex
try { Invoke-CheckedTool (Join-Path $Tools.FullName 'aapt.exe') @('add',$Unsigned,'classes.dex') } finally { Pop-Location }
$Aligned = Join-Path $Build 'aligned.apk'
Invoke-CheckedTool (Join-Path $Tools.FullName 'zipalign.exe') @('-f','4',$Unsigned,$Aligned)
$KeyStore = Join-Path $Build 'development.keystore'
if (-not (Test-Path $KeyStore)) {
    Invoke-CheckedTool (Join-Path $JavaHome 'bin/keytool.exe') @('-genkeypair','-keystore',$KeyStore,'-storepass','android','-keypass','android','-alias','androiddev','-dname','CN=Android Dev MCP Development','-keyalg','RSA','-keysize','2048','-validity','10000')
}
$Apk = Join-Path $Build 'android-dev-helper.apk'
Invoke-CheckedTool (Join-Path $JavaHome 'bin/java.exe') @('-jar',(Join-Path $Tools.FullName 'lib/apksigner.jar'),'sign','--ks',$KeyStore,'--ks-key-alias','androiddev','--ks-pass','pass:android','--key-pass','pass:android','--out',$Apk,$Aligned)
Invoke-CheckedTool (Join-Path $JavaHome 'bin/java.exe') @('-jar',(Join-Path $Tools.FullName 'lib/apksigner.jar'),'verify',$Apk)
Write-Output "Helper APK built at $Apk"
