<#
.SYNOPSIS
  Banc d'essai du jeu en ligne sur un seul PC (docs/online-multiplayer/BANC.md).

.DESCRIPTION
  -Essais      (par défaut) scénarios automatiques : vrai iNetbox et vrai iRelay en local, clients
               iBox simulés en Rust (cargo test --lib netplay::banc_tests). Sortie filtrée.
  -Serveur     iNetbox + iRelay locaux sur le port fixe -Port (4390), comptes banc1 et banc2 (amis)
               et banc3 (inconnu) ; identifiants écrits dans <Dossier>\comptes.json. Ctrl+C pour arrêter.
  -Construire  deux iBox d'essai branchés sur l'iNetbox local (IBOX_INETBOX_URL, à la compilation),
               identifiants app.ibox.banc1 et app.ibox.banc2 : données séparées, l'iBox installé
               n'est jamais touché. Rangés dans <Dossier>\iBox-banc1|2\programme\.
  -Lancer      lance les deux iBox d'essai par tâches planifiées uniques (l'AppData du shell de
               Claude est virtualisée : une instance lancée depuis ce shell n'écrirait pas au bon endroit).

  Dossier de test (hors dépôt) : -Dossier, par défaut Documents\iBox-banc-online. Les homebrews
  vont dans <Dossier>\roms (voir BANC.md, « Homebrews »).
#>
param(
  [switch]$Essais,
  [switch]$Serveur,
  [switch]$Construire,
  [switch]$Lancer,
  [int]$Port = 4390,
  [int[]]$Instances = @(1, 2),
  [string]$Dossier = (Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'iBox-banc-online')
)
$ErrorActionPreference = 'Stop'
$racine = Split-Path -Parent $PSScriptRoot
$inetbox = Join-Path $racine 'services\inetbox'
if (-not ($Serveur -or $Construire -or $Lancer)) { $Essais = $true }
New-Item -ItemType Directory -Force -Path $Dossier | Out-Null

function Assurer-Modules {
  if (-not (Test-Path (Join-Path $inetbox 'node_modules\tsx'))) {
    Write-Host 'Modules d''iNetbox absents : npm ci dans services\inetbox'
    Push-Location $inetbox; try { npm ci --no-audit --no-fund | Out-Null } finally { Pop-Location }
  }
}

if ($Essais) {
  Assurer-Modules
  Push-Location (Join-Path $racine 'src-tauri')
  try {
    $env:BANC_VERBEUX = '1'
    $sortie = cargo test --lib netplay::banc_tests -- --nocapture --test-threads 1 2>&1
    $code = $LASTEXITCODE
    $sortie | ForEach-Object { "$_" } | Where-Object { $_ -match '^\[banc\]|^test |test result|panicked|FAILED|error(\[|:)' }
    if ($code -ne 0) { Write-Host "Échec des essais du banc (code $code)" -ForegroundColor Red; exit $code }
  } finally { Remove-Item Env:BANC_VERBEUX -ErrorAction SilentlyContinue; Pop-Location }
}

if ($Serveur) {
  Assurer-Modules
  $comptes = Join-Path $Dossier 'comptes.json'
  Write-Host "iNetbox local : http://127.0.0.1:$Port ; comptes dans $comptes ; Ctrl+C pour arrêter."
  Push-Location $inetbox
  try { node --import tsx ../../scripts/banc-online/serveur.ts --port $Port --comptes 3 --sortie $comptes }
  finally { Pop-Location }
}

if ($Construire) {
  Push-Location $racine
  try {
    foreach ($n in $Instances) {
      # La session iNetbox est rangée dans le coffre Windows sous une clé tirée de l'adresse du
      # serveur (inetbox.rs, credential), pas de l'identifiant de l'app : deux adresses écrites
      # différemment (barre finale) pour que chaque iBox garde son propre compte.
      $env:IBOX_INETBOX_URL = "http://127.0.0.1:$Port" + ('/' * ($n - 1))
      $conf = Join-Path $env:TEMP "banc-online-$n.json"
      @{ productName = "iBox banc $n"; identifier = "app.ibox.banc$n"; bundle = @{ active = $false } } | ConvertTo-Json | Set-Content -Encoding utf8 $conf
      Write-Host "Construction de l'iBox banc $n (iNetbox $env:IBOX_INETBOX_URL)..."
      npx tauri build --no-bundle --config $conf 2>&1 | Select-String -Pattern 'error|Finished|warning: unused' | Select-Object -Last 5
      if ($LASTEXITCODE -ne 0) { throw "construction $n en échec" }
      $dest = Join-Path $Dossier "iBox-banc$n\programme"
      New-Item -ItemType Directory -Force -Path $dest | Out-Null
      Copy-Item (Join-Path $racine 'src-tauri\target\release\ibox.exe') (Join-Path $dest "iBox banc $n.exe") -Force
      if (Test-Path (Join-Path $racine 'src-tauri\target\release\resources')) {
        Copy-Item (Join-Path $racine 'src-tauri\target\release\resources') $dest -Recurse -Force
      }
    }
  } finally { Remove-Item Env:IBOX_INETBOX_URL -ErrorAction SilentlyContinue; Pop-Location }
}

if ($Lancer) {
  foreach ($n in $Instances) {
    $exe = Join-Path $Dossier "iBox-banc$n\programme\iBox banc $n.exe"
    if (-not (Test-Path $exe)) { throw "Absent : $exe (lancer d'abord -Construire)" }
    # script lancé hors du conteneur de Claude, avec DevTools sur 9340 + n (CDP)
    $script = Join-Path $Dossier "lancer-banc$n.ps1"
    @"
`$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = '--remote-debugging-port=$(9340 + $n)'
Start-Process -FilePath '$exe' -WorkingDirectory '$(Split-Path $exe)'
"@ | Set-Content -Encoding utf8 $script
    $tache = "iBoxBancOnline$n"
    schtasks /create /tn $tache /sc once /st 23:59 /f /tr "powershell -NoProfile -ExecutionPolicy Bypass -File `"$script`"" | Out-Null
    schtasks /run /tn $tache | Out-Null
    Start-Sleep -Seconds 2
    schtasks /delete /tn $tache /f | Out-Null
    Write-Host "iBox banc $n lancé (CDP sur le port $(9340 + $n))."
  }
}
