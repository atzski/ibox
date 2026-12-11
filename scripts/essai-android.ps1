# Version d'essai Android sur PC (docs/ANDROID.md §20) : le vrai iBox Android, simulé sur Windows
# (AYN Thor à deux écrans, Retroid, Anbernic). Données, connexion et clés à part de l'iBox installé
# (identifiant app.ibox.essai-android, coffre « iBox Essai Android »). Jamais publiée.
#
#   .\scripts\essai-android.ps1                  construit et copie dans Bureau\iBox Essai Android
#   .\scripts\essai-android.ps1 -Dest <dossier>  ailleurs
#
# À relancer après chaque changement de la mise à jour Android, pour l'essayer tout de suite.
param([string]$Dest = (Join-Path ([Environment]::GetFolderPath("Desktop")) "iBox Essai Android"))
$ErrorActionPreference = "Stop"
$root = Split-Path $PSScriptRoot -Parent
Push-Location $root
try {
  New-Item -ItemType Directory -Force (Join-Path $root "src-tauri\resources\vosk") | Out-Null
  $env:VITE_IBOX_ESSAI = "1"
  $env:CARGO_INCREMENTAL = "0"
  npx tauri build --config src-tauri/tauri.essai.conf.json --features essai --no-bundle
  if ($LASTEXITCODE -ne 0) { throw "Construction échouée ($LASTEXITCODE)." }
  New-Item -ItemType Directory -Force $Dest | Out-Null
  $exe = Join-Path $Dest "iBox Essai Android.exe"
  Copy-Item (Join-Path $root "src-tauri\target\release\ibox.exe") $exe -Force
  Write-Host "Version d'essai prête : $exe"
} finally {
  Remove-Item Env:VITE_IBOX_ESSAI -ErrorAction SilentlyContinue
  Pop-Location
}
