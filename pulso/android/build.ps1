param(
    [Parameter(Mandatory)][string]$SdkRoot,
    [string]$JavaHome = $env:JAVA_HOME,
    [Parameter(Mandatory)][string]$KeyStore,
    [string]$Output = (Join-Path $PSScriptRoot '..\Pulso.apk')
)
$ErrorActionPreference = 'Stop'
$env:JAVA_HOME = $JavaHome
function Run([string]$Tool, [string[]]$Arguments) {
    & $Tool @Arguments
    if ($LASTEXITCODE -ne 0) { throw "Falha em $Tool ($LASTEXITCODE)." }
}
$SdkRoot = (Resolve-Path -LiteralPath $SdkRoot).Path
$Platform = Get-ChildItem (Join-Path $SdkRoot platforms) -Directory |
    Where-Object { $_.Name -match '^android-\d+$' } |
    Sort-Object { [int]$_.Name.Substring(8) } -Descending | Select-Object -First 1
$Tools = Get-ChildItem (Join-Path $SdkRoot build-tools) -Directory |
    Where-Object { $_.Name -match '^\d+\.\d+\.\d+$' } |
    Sort-Object { [version]$_.Name } -Descending | Select-Object -First 1
$AndroidJar = Join-Path $Platform.FullName android.jar
$Build = Join-Path ([IO.Path]::GetTempPath()) ('pulso-android-' + [guid]::NewGuid().ToString('N'))
$Classes = Join-Path $Build classes
$Dex = Join-Path $Build dex
$Web = Join-Path $Build assets/web
$Unsigned = Join-Path $Build unsigned.apk
$Aligned = Join-Path $Build aligned.apk
$Jar = Join-Path $Build classes.jar
$Project = Split-Path -Parent $PSScriptRoot
$KeyStore = [IO.Path]::GetFullPath($KeyStore)
$Output = [IO.Path]::GetFullPath($Output)
try {
    $null = New-Item -ItemType Directory -Force -Path $Classes,$Dex,$Web
    foreach ($Name in @('index.html','style.css','app.js','fundo.jpg')) {
        Copy-Item -LiteralPath (Join-Path $Project $Name) -Destination $Web
    }
    Run (Join-Path $JavaHome bin/javac.exe) @('--release','8','-encoding','UTF-8','-classpath',$AndroidJar,'-d',$Classes,(Join-Path $PSScriptRoot MainActivity.java))
    Run (Join-Path $JavaHome bin/jar.exe) @('cf',$Jar,'-C',$Classes,'.')
    Run (Join-Path $Tools.FullName d8.bat) @('--release','--min-api','29','--lib',$AndroidJar,'--output',$Dex,$Jar)
    $Aapt2 = Join-Path $Tools.FullName aapt2.exe
    $Resources = Join-Path $Build resources.zip
    Run $Aapt2 @('compile','--dir',(Join-Path $PSScriptRoot res),'-o',$Resources)
    Run $Aapt2 @('link','-o',$Unsigned,'-I',$AndroidJar,'--manifest',(Join-Path $PSScriptRoot AndroidManifest.xml),$Resources)
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $Archive = [IO.Compression.ZipFile]::Open($Unsigned, [IO.Compression.ZipArchiveMode]::Update)
    try {
        foreach ($File in (Get-ChildItem -LiteralPath $Web -File)) {
            $null = [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($Archive, $File.FullName, "assets/web/$($File.Name)")
        }
        $null = [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($Archive, (Join-Path $Dex classes.dex), 'classes.dex')
    } finally {
        $Archive.Dispose()
    }
    Run (Join-Path $Tools.FullName zipalign.exe) @('-f','4',$Unsigned,$Aligned)
    if (!$env:PULSO_SIGNING_PASSWORD) { throw 'Defina PULSO_SIGNING_PASSWORD para assinar o APK.' }
    if (!(Test-Path -LiteralPath $KeyStore)) {
        Run (Join-Path $JavaHome bin/keytool.exe) @('-genkeypair','-storetype','PKCS12','-keystore',$KeyStore,'-storepass:env','PULSO_SIGNING_PASSWORD','-alias','pulso','-keyalg','RSA','-keysize','2048','-validity','10000','-dname','CN=Pulso','-noprompt')
    }
    $Signer = Join-Path $Tools.FullName apksigner.bat
    Run $Signer @('sign','--ks',$KeyStore,'--ks-key-alias','pulso','--ks-pass','env:PULSO_SIGNING_PASSWORD','--out',$Output,$Aligned)
    Run $Signer @('verify','--verbose',$Output)
    Run (Join-Path $Tools.FullName aapt2.exe) @('dump','badging',$Output)
} finally {
    $Resolved = [IO.Path]::GetFullPath($Build)
    $Temp = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\') + '\'
    if ($Resolved.StartsWith($Temp, [StringComparison]::OrdinalIgnoreCase) -and
        [IO.Path]::GetFileName($Resolved) -match '^pulso-android-[a-f0-9]{32}$' -and
        (Test-Path -LiteralPath $Resolved)) {
        Remove-Item -LiteralPath $Resolved -Recurse -Force
    }
}



