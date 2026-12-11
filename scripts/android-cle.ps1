# Crée la clé de publication Android d'iBox, UNE SEULE FOIS (docs/ANDROID.md §13.2).
#
#   .\scripts\android-cle.ps1
#
# keytool demande le mot de passe (deux fois), puis une troisième fois pour lire l'empreinte du
# certificat. Le mot de passe n'est écrit nulle part : gardez-le dans votre gestionnaire de mots de
# passe. La clé va à côté de la clé de mise à jour du bureau (ibox-android.jks), son empreinte (pas
# secrète) dans ibox-android-cert.txt, lue par release.ps1 -Android pour vérifier chaque APK.
#
# Clé perdue = plus aucune mise à jour possible pour les iBox Android installés. Faites-en une copie
# sur un support séparé (clé USB, coffre chiffré). Jamais dans le dépôt, le coffre Obsidian ou une release.
param([string]$KeyDir = "$env:USERPROFILE\Documents\iBox-sauvegarde\signature")
# keytool écrit sur la sortie d'erreur : on juge à son code de retour
$ErrorActionPreference = "Continue"
$jks = Join-Path $KeyDir "ibox-android.jks"
$certFile = Join-Path $KeyDir "ibox-android-cert.txt"
if (Test-Path -LiteralPath $jks) {
  Write-Error "Une clé existe déjà : $jks. Ne la recréez jamais (les iBox Android installés ne pourraient plus se mettre à jour)."; exit 1
}
$java = if ($env:JAVA_HOME) { $env:JAVA_HOME } else { [Environment]::GetEnvironmentVariable("JAVA_HOME", "User") }
$keytool = Join-Path $java "bin\keytool.exe"
if (-not (Test-Path -LiteralPath $keytool)) { throw "keytool introuvable ($keytool) : JAVA_HOME doit pointer vers le JDK d'Android Studio (docs/ANDROID.md §3)." }
New-Item -ItemType Directory -Force $KeyDir | Out-Null

Write-Host "Création de la clé (RSA 4096 bits, 100 ans). Choisissez un mot de passe solide et notez-le dans votre gestionnaire."
& $keytool -genkeypair -v -keystore $jks -storetype PKCS12 -alias ibox -keyalg RSA -keysize 4096 -validity 36500 -dname "CN=iBox, O=atzski"
if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $jks)) { throw "keytool a échoué : aucune clé créée." }

Write-Host ""
Write-Host "Lecture de l'empreinte du certificat (mot de passe demandé une dernière fois)."
$list = (& $keytool -list -v -keystore $jks -alias ibox | Out-String)
# « SHA256: » en anglais, « SHA 256: » dans keytool en français
$m = [regex]::Match($list, 'SHA ?256:\s*([0-9A-Fa-f:]{95})')
if (-not $m.Success) { throw "Empreinte illisible : relancez « keytool -list -v -keystore $jks -alias ibox » et copiez la ligne SHA256 dans $certFile." }
$digest = ($m.Groups[1].Value -replace ':', '').ToLowerInvariant()
[IO.File]::WriteAllText($certFile, "$digest`n", [Text.UTF8Encoding]::new($false))

Write-Host ""
Write-Host "Clé créée : $jks"
Write-Host "Empreinte : $digest (dans $certFile)"
Write-Host "À faire maintenant : copier $jks sur un support séparé, et le mot de passe dans votre gestionnaire."
