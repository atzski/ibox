# Version Android de la publication (docs/ANDROID.md §12.2 et §13), chargée par release.ps1 -Android.
#
# Clé de publication : <dossier de la clé de mise à jour>\ibox-android.jks, créée une seule fois par
# scripts\android-cle.ps1, avec l'empreinte de son certificat dans ibox-android-cert.txt (pas secrète).
# Le mot de passe n'est écrit nulle part : IBOX_ANDROID_KEYSTORE_PASSWORD s'il est défini, sinon il
# est demandé au moment de construire.

function Find-AndroidSdk {
  $sdk = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { [Environment]::GetEnvironmentVariable("ANDROID_HOME", "User") }
  if (-not $sdk -or -not (Test-Path -LiteralPath $sdk)) { throw "SDK Android introuvable (ANDROID_HOME) : la version Android se construit avec la chaîne de docs/ANDROID.md §3." }
  $sdk
}

# apksigner du build-tools le plus récent.
function Find-ApkSigner {
  $tools = Join-Path (Find-AndroidSdk) "build-tools"
  $dir = Get-ChildItem -LiteralPath $tools -Directory | Sort-Object { [version]($_.Name -replace '[^\d.].*$', '') } | Select-Object -Last 1
  $signer = Join-Path $dir.FullName "apksigner.bat"
  if (-not (Test-Path -LiteralPath $signer)) { throw "apksigner introuvable dans $tools." }
  $signer
}

# Empreinte SHA-256 du certificat qui signe l'APK (minuscules, sans séparateurs).
function Get-ApkCertDigest([string]$apk) {
  $signer = Find-ApkSigner
  if (-not $env:JAVA_HOME) { $env:JAVA_HOME = [Environment]::GetEnvironmentVariable("JAVA_HOME", "User") }
  # apksigner écrit ses avertissements sur la sortie d'erreur : pas une erreur de PowerShell 5
  $eap = $ErrorActionPreference; $ErrorActionPreference = "Continue"
  try { $out = (& $signer verify --print-certs $apk 2>&1 | Out-String) } finally { $ErrorActionPreference = $eap }
  if ($LASTEXITCODE -ne 0) { throw "APK non signé ou abîmé : $out" }
  $m = [regex]::Match($out, 'certificate SHA-256 digest:\s*([0-9a-fA-F]{64})')
  if (-not $m.Success) { throw "Empreinte du certificat illisible dans la réponse d'apksigner." }
  $m.Groups[1].Value.ToLowerInvariant()
}

# Empreinte attendue, notée par android-cle.ps1.
function Get-AndroidExpectedDigest([string]$keyDir) {
  $file = Join-Path $keyDir "ibox-android-cert.txt"
  if (-not (Test-Path -LiteralPath $file)) { throw "Empreinte du certificat Android introuvable : $file (scripts\android-cle.ps1 l'écrit)." }
  $digest = ((Get-Content -LiteralPath $file -First 1) -replace '[^0-9a-fA-F]', '').ToLowerInvariant()
  if ($digest.Length -ne 64) { throw "$file doit contenir l'empreinte SHA-256 du certificat (64 chiffres hexadécimaux)." }
  $digest
}

# Fichiers à analyser dans l'APK : l'archive est compressée, on en lit le contenu décompressé.
function Expand-ApkForScan([string]$apk) {
  $tmp = Join-Path ([IO.Path]::GetTempPath()) ("ibox-apk-" + [guid]::NewGuid().ToString("N"))
  New-Item -ItemType Directory -Force $tmp | Out-Null
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  # un fichier par entrée, numéroté : l'APK contient des noms qui ne diffèrent que par la casse
  # (res/2F.xml et res/2f.xml), que Windows ne peut pas extraire côte à côte
  $zip = [IO.Compression.ZipFile]::OpenRead($apk)
  try {
    $n = 0
    foreach ($entry in $zip.Entries) {
      if ($entry.FullName.EndsWith('/')) { continue }
      $n++
      [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, (Join-Path $tmp ("{0:d5}_{1}" -f $n, $entry.Name)))
    }
  } finally { $zip.Dispose() }
  $tmp
}

# Construit l'APK de publication signé, le vérifie et le copie dans $Dest ; renvoie son chemin.
function Build-AndroidRelease {
  param(
    [string]$Root,
    [string]$Dest,
    [string]$Version,
    [string]$UpdateUrl,
    [string]$KeyDir,
    [string[]]$Remaps,
    [scriptblock]$SetSecrets,
    [scriptblock]$AssertNoLeak
  )
  # toute erreur arrête la publication (vérifications comprises), quel que soit l'appelant
  $ErrorActionPreference = "Stop"
  $keystore = Join-Path $KeyDir "ibox-android.jks"
  if (-not (Test-Path -LiteralPath $keystore)) { throw "Clé Android introuvable : $keystore. Créez-la une seule fois : .\scripts\android-cle.ps1" }
  $expected = Get-AndroidExpectedDigest $KeyDir
  $local = Join-Path $Root "src-tauri\gen\android\keystore.properties"
  if (Test-Path -LiteralPath $local) { throw "$local passerait avant la clé d'iBox : retirez-le pour publier." }

  $vars = "IBOX_ANDROID_KEYSTORE", "IBOX_ANDROID_KEYSTORE_PASSWORD", "IBOX_ANDROID_KEY_ALIAS", "IBOX_ANDROID_KEY_PASSWORD", "IBOX_UPDATE_URL", "CARGO_ENCODED_RUSTFLAGS", "IBOX_SS_DEVID", "IBOX_SS_DEVPASSWORD", "IBOX_SS_SOFTNAME", "IBOX_GOOGLE_CLIENT_ID", "IBOX_GOOGLE_CLIENT_SECRET", "CARGO_INCREMENTAL"
  $saved = @{}
  foreach ($var in $vars) { $saved[$var] = [Environment]::GetEnvironmentVariable($var) }
  try {
    $password = $env:IBOX_ANDROID_KEYSTORE_PASSWORD
    if (-not $password) {
      $secure = Read-Host "Mot de passe de la clé Android ($keystore)" -AsSecureString
      $password = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure))
    }
    $env:IBOX_ANDROID_KEYSTORE = (Resolve-Path -LiteralPath $keystore).Path
    $env:IBOX_ANDROID_KEYSTORE_PASSWORD = $password
    $env:IBOX_ANDROID_KEY_ALIAS = "ibox"
    $env:IBOX_ANDROID_KEY_PASSWORD = $password
    $env:IBOX_UPDATE_URL = $UpdateUrl
    $env:CARGO_ENCODED_RUSTFLAGS = $Remaps -join [char]0x1f
    $env:CARGO_INCREMENTAL = "0"
    if ($SetSecrets) { & $SetSecrets }
    & (Join-Path $Root "scripts\android-build.ps1") -Target aarch64 -Release | Out-Host
    if (-not $?) { throw "Échec de la construction Android. Rien n'est publié." }
  } finally {
    foreach ($var in $vars) { if ($null -eq $saved[$var] -or $saved[$var] -eq "") { Remove-Item -LiteralPath "Env:$var" -ErrorAction SilentlyContinue } else { [Environment]::SetEnvironmentVariable($var, $saved[$var]) } }
  }

  $built = Join-Path $Root "src-tauri\gen\android\app\build\outputs\apk\arm64\release\app-arm64-release.apk"
  if (-not (Test-Path -LiteralPath $built)) { throw "APK de publication introuvable : $built" }
  $digest = Get-ApkCertDigest $built
  if ($digest -ne $expected) {
    throw "L'APK n'est pas signé par la clé d'iBox (certificat $digest, attendu $expected) : il casserait les mises à jour. Rien n'est publié."
  }
  $apk = Join-Path $Dest "iBox_${Version}_android-arm64.apk"
  Copy-Item -LiteralPath $built -Destination $apk -Force

  $tmp = Expand-ApkForScan $apk
  try {
    $lib = Get-ChildItem -LiteralPath $tmp -File -Filter "*_libibox_lib.so" | Select-Object -First 1
    if (-not $lib) { throw "Bibliothèque d'iBox absente de l'APK." }
    $latin1 = [Text.Encoding]::GetEncoding(28591)
    if ($latin1.GetString([IO.File]::ReadAllBytes($lib.FullName)).IndexOf($UpdateUrl) -lt 0) {
      throw "L'adresse de mise à jour n'est pas intégrée à la version Android."
    }
    & $AssertNoLeak (@($apk) + @(Get-ChildItem -LiteralPath $tmp -Recurse -File | ForEach-Object FullName))
  } finally {
    Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
  }
  Write-Host "Android : APK signé par la clé d'iBox ($apk)."
  $apk
}
