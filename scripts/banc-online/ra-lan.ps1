<#
.SYNOPSIS
  Rejoue sur un seul PC l'invité RetroArch par la découverte LAN (docs/ANDROID.md §40.7, BANC.md).

.DESCRIPTION
  1. Un vrai RetroArch hôte, protégé par un mot de passe, sur le port -PortHote.
  2. `ra_lan::GuestLan` ouvert vers lui (essai Rust ignoré banc_ra_lan_pont_pour_vrai_retroarch),
     qui vérifie la réponse à la découverte et écrit le port de son pont.
  3. Un second vrai RetroArch rejoint le pont ; sa boîte du mot de passe est validée vide (Entrée),
     comme sur la Thor. Le pont remplace le hachage : la connexion doit tenir.
  Avec -Direct : témoin négatif, l'invité rejoint l'hôte sans le pont ; la connexion doit tomber.

  Captures des deux fenêtres dans <Dossier>\ra-lan\. Ne lance que le RetroArch de test du dossier.
#>
param(
  [string]$Dossier = (Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'iBox-banc-online'),
  [int]$PortHote = 55500,
  [int]$Decouverte = 55436,
  [switch]$Direct
)
$ErrorActionPreference = 'Stop'
$racine = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$ra = Join-Path $Dossier 'retroarch\RetroArch-Win64'
$exe = Join-Path $ra 'retroarch.exe'
$coeur = Join-Path $ra 'cores\fceumm_libretro.dll'
$rom = Join-Path $Dossier 'roms\nes\croom\croom.nes'
foreach ($f in $exe, $coeur, $rom) { if (-not (Test-Path $f)) { throw "Absent : $f (voir BANC.md, « Homebrews »)" } }
$travail = Join-Path $Dossier 'ra-lan'
New-Item -ItemType Directory -Force -Path $travail | Out-Null
$mdp = 'banc-ra-lan'
Set-Content -Encoding ascii (Join-Path $travail 'hote.cfg') "video_fullscreen = `"false`"`nnetplay_password = `"$mdp`"`nmenu_driver = `"rgui`""
Set-Content -Encoding ascii (Join-Path $travail 'invite.cfg') "video_fullscreen = `"false`"`nnetplay_password = `"`"`nmenu_driver = `"rgui`""

function Arreter-RetroArch { Get-Process retroarch -EA 0 | Where-Object { $_.Path -like "$ra*" } | Stop-Process -Force }
function Connexions { @(Get-NetTCPConnection -LocalPort $PortHote -State Established -EA 0).Count }
function Capturer([string]$nom) {
  Add-Type -AssemblyName System.Drawing
  if (-not ('BancFenetre' -as [type])) {
    Add-Type @"
using System; using System.Runtime.InteropServices;
public class BancFenetre { [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out R r);
[DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr dc, uint f);
public struct R { public int L, T, Ri, B; } }
"@
  }
  foreach ($p in Get-Process retroarch -EA 0 | Where-Object { $_.Path -like "$ra*" -and $_.MainWindowHandle -ne 0 }) {
    $r = New-Object BancFenetre+R; [BancFenetre]::GetWindowRect($p.MainWindowHandle, [ref]$r) | Out-Null
    $bmp = New-Object System.Drawing.Bitmap ($r.Ri - $r.L), ($r.B - $r.T); $g = [System.Drawing.Graphics]::FromImage($bmp)
    $dc = $g.GetHdc(); [BancFenetre]::PrintWindow($p.MainWindowHandle, $dc, 2) | Out-Null; $g.ReleaseHdc($dc)
    $role = if ($p.Id -eq $hote.Id) { 'hote' } else { 'invite' }
    $bmp.Save((Join-Path $travail "$nom-$role.png"))
  }
}

Arreter-RetroArch
$hote = Start-Process $exe -PassThru -WorkingDirectory $ra -ArgumentList @('-c', "`"$travail\hote.cfg`"", '-L', "`"$coeur`"", '-H', "--port=$PortHote", '--nick=hote', "`"$rom`"")
Start-Sleep 5
$essai = $null
try {
  if ($Direct) {
    $cible = $PortHote
  } else {
    $pont = Join-Path $travail 'pont.txt'
    Remove-Item $pont -EA 0
    $env:BANC_RA_HOTE = "$PortHote"; $env:BANC_RA_MDP = $mdp; $env:BANC_RA_PONT = $pont
    $env:BANC_RA_DECOUVERTE = "$Decouverte"; $env:BANC_RA_SECONDES = '40'
    $essai = Start-Process cargo -PassThru -NoNewWindow -WorkingDirectory (Join-Path $racine 'src-tauri') `
      -RedirectStandardError (Join-Path $travail 'essai.log') -RedirectStandardOutput (Join-Path $travail 'essai-sortie.log') `
      -ArgumentList @('test', '--lib', 'netplay::banc_tests::banc_ra_lan_pont_pour_vrai_retroarch', '--', '--ignored', '--nocapture')
    $limite = (Get-Date).AddMinutes(10)
    while (-not (Test-Path $pont)) {
      if ($essai.HasExited -or (Get-Date) -gt $limite) { throw "Pont jamais ouvert (voir $travail\essai.log)" }
      Start-Sleep -Milliseconds 500
    }
    $cible = [int](Get-Content $pont)
    Write-Host "Découverte : réponse de 688 octets ; pont sur le port $cible"
  }
  $invite = Start-Process $exe -PassThru -WorkingDirectory $ra -ArgumentList @('-c', "`"$travail\invite.cfg`"", '-L', "`"$coeur`"", '-C', '127.0.0.1', "--port=$cible", '--nick=invite', "`"$rom`"")
  Start-Sleep 6
  Capturer 'avant'
  $sh = New-Object -ComObject WScript.Shell
  if (-not $sh.AppActivate($invite.Id)) { throw 'Fenêtre de l''invité introuvable' }
  Start-Sleep -Milliseconds 400
  $sh.SendKeys('{ENTER}')
  Start-Sleep 8
  $n = Connexions
  Capturer 'apres'
  $ok = if ($Direct) { $n -eq 0 } else { $n -ge 1 }
  Write-Host ("Connexions établies chez l'hôte 8 s après le mot de passe vide : $n (attendu : " + $(if ($Direct) { '0, refus' } else { 'au moins 1' }) + ')')
  Write-Host ($(if ($ok) { 'RÉUSSI' } else { 'ÉCHEC' }) + " ; captures dans $travail")
  if (-not $ok) { exit 1 }
} finally {
  Arreter-RetroArch
  if ($essai -and -not $essai.HasExited) { $essai | Stop-Process -Force -EA 0; Get-Process ibox-* -EA 0 | Where-Object { $_.Path -like "*banc-online-f3ccae*" -or $_.Path -like "$racine*" } | Stop-Process -Force -EA 0 }
  'BANC_RA_HOTE', 'BANC_RA_MDP', 'BANC_RA_PONT', 'BANC_RA_DECOUVERTE', 'BANC_RA_SECONDES' | ForEach-Object { Remove-Item "Env:$_" -EA 0 }
}
