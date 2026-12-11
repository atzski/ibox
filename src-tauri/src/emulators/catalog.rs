//! Catalogue des émulateurs qu'iBox sait installer : source officielle,
//! archive attendue, exécutable, profil de lancement. Source de vérité côté
//! natif : le frontend ne fournit jamais d'URL, seulement un identifiant de
//! paquet de cette liste.
//!
//! Distributions vérifiées le 2026-11-17 (voir docs/PLATFORMS.md) :
//! GitHub Releases (empreinte SHA-256 publiée par GitHub pour chaque fichier),
//! API de mise à jour officielle de Dolphin, serveur officiel de libretro.

use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Archive {
    Zip,
    SevenZ,
    /// `.tar.xz` (versions Linux).
    TarXz,
    /// `.tar.gz` (versions Linux de KytyPS5 et SharpEmu).
    TarGz,
    /// Programme publié seul, sans archive (VIctory-NVIDIA : `victory.exe`).
    Exe,
}

/// Fichier attendu dans une release GitHub (comparaison sans casse).
#[derive(Debug, Clone, Copy)]
pub struct AssetMatch {
    pub starts: &'static str,
    pub ends: &'static str,
    pub excludes: &'static [&'static str],
}

impl AssetMatch {
    pub fn matches(&self, name: &str) -> bool {
        let n = name.to_lowercase();
        n.starts_with(&self.starts.to_lowercase())
            && n.ends_with(&self.ends.to_lowercase())
            && !self.excludes.iter().any(|x| n.contains(&x.to_lowercase()))
    }
}

#[derive(Debug, Clone, Copy)]
pub enum Source {
    /// Dernière release d'un dépôt GitHub officiel : stable seulement, sauf
    /// `prerelease` (projet qui ne publie que des préversions, comme Fritchii).
    GitHub { repo: &'static str, asset: AssetMatch, prerelease: bool },
    /// Dernière release stable d'une forge Forgejo/Gitea officielle (API compatible
    /// avec celle de GitHub : `/api/v1/repos/{repo}/releases/latest`).
    Forgejo { base: &'static str, repo: &'static str, asset: AssetMatch },
    /// API de mise à jour officielle (dolphin-emu.org/update/latest/beta/).
    Dolphin,
    /// Dernière version stable sur buildbot.libretro.com.
    RetroArch,
    /// Cœur libretro du serveur officiel (même source que le « Online Updater » de RetroArch).
    LibretroCore { file: &'static str },
    /// Linux : application Flathub (`flatpak install --user`), voir `flatpak.rs`.
    Flathub { app: &'static str },
    /// Pas de distribution automatisable : parcours assisté vers le site officiel.
    Manual,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Maturity {
    /// Émulation mûre : la grande majorité des jeux fonctionne.
    Mature,
    /// Bonne compatibilité, quelques jeux exigeants posent problème.
    Good,
    /// Projet expérimental : beaucoup de jeux ne démarrent pas encore.
    Experimental,
}

#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Package {
    pub id: &'static str,
    pub name: &'static str,
    /// Profil de lancement (launcher::profiles).
    pub profile_id: &'static str,
    #[serde(skip)]
    pub source: Source,
    pub archive: Archive,
    /// Noms possibles de l'exécutable principal (sans casse, nom exact).
    #[serde(skip)]
    pub exe: &'static [&'static str],
    pub platforms: &'static [&'static str],
    pub homepage: &'static str,
    pub docs: &'static str,
    pub compatibility: Option<&'static str>,
    pub license: &'static str,
    pub maturity: Maturity,
    /// Taille maximale acceptée pour le téléchargement (octets).
    #[serde(skip)]
    pub max_download: u64,
    /// Fichiers créés après installation pour que l'émulateur range ses données
    /// dans le dossier utilisateur habituel (et non à côté du programme).
    #[serde(skip)]
    pub markers: &'static [&'static str],
    /// Paquet requis avant celui-ci (cœur libretro → RetroArch).
    pub requires: Option<&'static str>,
    /// Installation automatique possible.
    pub automatic: bool,
    /// Version spécialisée pour certains jeux (identifiants de titre) : proposée
    /// sur leur fiche, jamais associée d'office à la console.
    pub games: &'static [&'static str],
    /// Programme Windows seulement (code x64 du jeu lancé sur le PC) : jamais proposé sous Linux
    /// ni sur Android.
    pub windows_only: bool,
    /// Application compagne (jouer depuis sa console : chiaki-ng, Greenlight) : ouverte seule,
    /// jamais émulateur d'une console ni d'un jeu.
    pub companion: bool,
}

const MB: u64 = 1024 * 1024;

const fn gh(repo: &'static str, starts: &'static str, ends: &'static str, excludes: &'static [&'static str]) -> Source {
    Source::GitHub { repo, asset: AssetMatch { starts, ends, excludes }, prerelease: false }
}

/// Dépôt qui ne publie que des préversions : la plus récente est retenue.
const fn gh_pre(repo: &'static str, starts: &'static str, ends: &'static str, excludes: &'static [&'static str]) -> Source {
    Source::GitHub { repo, asset: AssetMatch { starts, ends, excludes }, prerelease: true }
}

pub const PACKAGES: &[Package] = &[
    Package {
        id: "ppsspp",
        name: "PPSSPP",
        profile_id: "ppsspp",
        source: gh("hrydgard/ppsspp", "PPSSPP-", "-Windows-x64.zip", &[]),
        archive: Archive::Zip,
        exe: &["PPSSPPWindows64.exe"],
        platforms: &["psp"],
        homepage: "https://www.ppsspp.org/",
        docs: "https://www.ppsspp.org/docs/getting-started/",
        compatibility: Some("https://report.ppsspp.org/games"),
        license: "GPL-2.0",
        maturity: Maturity::Mature,
        max_download: 200 * MB,
        // « installed.txt » : données dans Documents\PPSSPP (sinon « memstick » à côté du programme)
        markers: &["installed.txt"],
        requires: None,
        automatic: true,
        games: &[],
        windows_only: false,
        companion: false,
    },
    Package {
        id: "duckstation",
        name: "DuckStation",
        profile_id: "duckstation",
        source: gh("stenzek/duckstation", "duckstation-windows-x64-release.zip", "duckstation-windows-x64-release.zip", &[]),
        archive: Archive::Zip,
        exe: &["duckstation-qt-x64-ReleaseLTCG.exe", "duckstation-qt-x64-Release.exe"],
        platforms: &["ps1"],
        homepage: "https://www.duckstation.org/",
        docs: "https://github.com/stenzek/duckstation/wiki",
        compatibility: Some("https://docs.google.com/spreadsheets/d/1H66MxViRjjE5f8hOl5RQmF5woS1murio2dsLn14kEqo"),
        license: "CC BY-NC-ND 4.0",
        maturity: Maturity::Mature,
        max_download: 400 * MB,
        markers: &[],
        requires: None,
        automatic: true,
        games: &[],
        windows_only: false,
        companion: false,
    },
    Package {
        id: "pcsx2",
        name: "PCSX2",
        profile_id: "pcsx2",
        source: gh("PCSX2/pcsx2", "pcsx2-", "-windows-x64-Qt.7z", &["symbols"]),
        archive: Archive::SevenZ,
        exe: &["pcsx2-qt.exe"],
        platforms: &["ps2"],
        homepage: "https://pcsx2.net/",
        docs: "https://pcsx2.net/docs/",
        compatibility: Some("https://pcsx2.net/compat/"),
        license: "GPL-3.0",
        maturity: Maturity::Mature,
        max_download: 300 * MB,
        markers: &[],
        requires: None,
        automatic: true,
        games: &[],
        windows_only: false,
        companion: false,
    },
    Package {
        id: "dolphin",
        name: "Dolphin",
        profile_id: "dolphin",
        source: Source::Dolphin,
        archive: Archive::SevenZ,
        exe: &["Dolphin.exe"],
        platforms: &["gamecube", "wii"],
        homepage: "https://dolphin-emu.org/",
        docs: "https://dolphin-emu.org/docs/guides/",
        compatibility: Some("https://dolphin-emu.org/compat/"),
        license: "GPL-2.0+",
        maturity: Maturity::Mature,
        max_download: 300 * MB,
        markers: &[],
        requires: None,
        automatic: true,
        games: &[],
        windows_only: false,
        companion: false,
    },
    Package {
        id: "cemu",
        name: "Cemu",
        profile_id: "cemu",
        source: gh("cemu-project/Cemu", "cemu-", "-windows-x64.zip", &[]),
        archive: Archive::Zip,
        exe: &["Cemu.exe"],
        platforms: &["wiiu"],
        homepage: "https://cemu.info/",
        docs: "https://cemu.cfw.guide/",
        compatibility: Some("https://compat.cemu.info/"),
        license: "MPL-2.0",
        maturity: Maturity::Good,
        max_download: 300 * MB,
        markers: &[],
        requires: None,
        automatic: true,
        games: &[],
        windows_only: false,
        companion: false,
    },
    Package {
        id: "melonds",
        name: "melonDS",
        profile_id: "melonds",
        source: gh("melonDS-emu/melonDS", "melonDS-", "-windows-x86_64.zip", &[]),
        archive: Archive::Zip,
        exe: &["melonDS.exe"],
        platforms: &["ds"],
        homepage: "https://melonds.kuribo64.net/",
        docs: "https://melonds.kuribo64.net/faq.php",
        compatibility: None,
        license: "GPL-3.0",
        maturity: Maturity::Mature,
        max_download: 150 * MB,
        markers: &[],
        requires: None,
        automatic: true,
        games: &[],
        windows_only: false,
        companion: false,
    },
    Package {
        id: "azahar",
        name: "Azahar",
        profile_id: "azahar",
        source: gh("azahar-emu/azahar", "azahar-windows-msvc-", ".zip", &["installer", "libretro"]),
        archive: Archive::Zip,
        exe: &["azahar.exe"],
        platforms: &["3ds"],
        homepage: "https://azahar-emu.org/",
        docs: "https://azahar-emu.org/pages/faq/",
        compatibility: None,
        license: "GPL-2.0",
        maturity: Maturity::Good,
        max_download: 300 * MB,
        markers: &[],
        requires: None,
        automatic: true,
        games: &[],
        windows_only: false,
        companion: false,
    },
    Package {
        id: "eden",
        name: "Eden",
        profile_id: "eden",
        // forge officielle du projet (le miroir GitHub des versions a été bloqué par une demande
        // DMCA en février 2026) ; build MSVC standard : ni « pgo », ni ARM64, ni « rog-ally »
        source: Source::Forgejo {
            base: "https://git.eden-emu.dev",
            repo: "eden-emu/eden",
            asset: AssetMatch { starts: "Eden-Windows-", ends: "-amd64-msvc-standard.zip", excludes: &["pgo", "arm64", "rog-ally", "mingw"] },
        },
        archive: Archive::Zip,
        exe: &["eden.exe"],
        platforms: &["switch"],
        homepage: "https://eden-emu.dev",
        docs: "https://git.eden-emu.dev/eden-emu/eden/releases",
        compatibility: None,
        license: "GPL-3.0",
        maturity: Maturity::Good,
        max_download: 200 * MB,
        markers: &[],
        requires: None,
        automatic: true,
        games: &[],
        windows_only: false,
        companion: false,
    },
    Package {
        id: "lichii",
        name: "Lichii",
        profile_id: "lichii",
        // builds publiés à chaque changement ; « -pgo » est une variante d'optimisation
        source: gh("zortos293/Lichii", "lichii-windows-x86_64", ".zip", &["pgo"]),
        archive: Archive::Zip,
        exe: &["lichii.exe"],
        platforms: &["switch2", "switch"],
        homepage: "https://github.com/zortos293/Lichii",
        docs: "https://github.com/zortos293/Lichii#readme",
        compatibility: None,
        license: "GPL-3.0",
        maturity: Maturity::Experimental,
        max_download: 300 * MB,
        markers: &[],
        requires: None,
        automatic: true,
        games: &[],
        windows_only: false,
        companion: false,
    },
    Package {
        id: "fritchii",
        name: "Fritchii",
        // version de Lichii (même programme lichii.exe, mêmes options de lancement)
        profile_id: "lichii",
        // préversions seulement ; « debug-symbols » n'est pas nécessaire pour jouer
        source: gh_pre("Frizti/Fritchii", "Fritchii-", "-Windows-x64.zip", &["debug-symbols"]),
        archive: Archive::Zip,
        exe: &["lichii.exe"],
        platforms: &["switch2"],
        homepage: "https://github.com/Frizti/Fritchii",
        docs: "https://github.com/Frizti/Fritchii/releases",
        compatibility: None,
        license: "GPL-3.0",
        maturity: Maturity::Good,
        max_download: 300 * MB,
        markers: &[],
        requires: None,
        automatic: true,
        // The Legend of Zelda: Ocarina of Time (Switch 2), OotProgramId de Fritchii
        // (src/core/hle/kernel/svc/svc_nx2_oot_poll.cpp)
        games: &["0400486024DEC000"],
        windows_only: false,
        companion: false,
    },
    Package {
        id: "mgba",
        name: "mGBA",
        profile_id: "mgba",
        source: gh("mgba-emu/mgba", "mGBA-", "-win64.7z", &[]),
        archive: Archive::SevenZ,
        exe: &["mGBA.exe"],
        platforms: &["gba", "gb", "gbc"],
        homepage: "https://mgba.io/",
        docs: "https://mgba.io/faq.html",
        compatibility: None,
        license: "MPL-2.0",
        maturity: Maturity::Mature,
        max_download: 120 * MB,
        markers: &[],
        requires: None,
        automatic: true,
        games: &[],
        windows_only: false,
        companion: false,
    },
    Package {
        id: "sameboy",
        name: "SameBoy",
        profile_id: "sameboy",
        source: gh("LIJI32/SameBoy", "sameboy_winsdl_", ".zip", &[]),
        archive: Archive::Zip,
        exe: &["sameboy.exe"],
        platforms: &["gb", "gbc"],
        homepage: "https://sameboy.github.io/",
        docs: "https://sameboy.github.io/features/",
        compatibility: None,
        license: "Expat (MIT)",
        maturity: Maturity::Mature,
        max_download: 60 * MB,
        markers: &[],
        requires: None,
        automatic: true,
        games: &[],
        windows_only: false,
        companion: false,
    },
    Package {
        id: "mesen",
        name: "Mesen",
        profile_id: "mesen",
        source: gh("SourMesen/Mesen2", "Mesen_", "_Windows.zip", &[]),
        archive: Archive::Zip,
        exe: &["Mesen.exe"],
        platforms: &["nes", "snes"],
        homepage: "https://www.mesen.ca/",
        docs: "https://www.mesen.ca/docs/",
        compatibility: None,
        license: "GPL-3.0",
        maturity: Maturity::Mature,
        max_download: 150 * MB,
        markers: &[],
        requires: None,
        automatic: true,
        games: &[],
        windows_only: false,
        companion: false,
    },
    Package {
        id: "rmg",
        name: "Rosalie's Mupen GUI",
        profile_id: "rmg",
        source: gh("Rosalie241/RMG", "RMG-Portable-Windows64-", ".zip", &[]),
        archive: Archive::Zip,
        exe: &["RMG.exe"],
        platforms: &["n64"],
        homepage: "https://github.com/Rosalie241/RMG",
        docs: "https://github.com/Rosalie241/RMG#readme",
        compatibility: None,
        license: "GPL-3.0",
        maturity: Maturity::Good,
        max_download: 250 * MB,
        markers: &[],
        requires: None,
        automatic: true,
        games: &[],
        windows_only: false,
        companion: false,
    },
    Package {
        id: "rpcs3",
        name: "RPCS3",
        profile_id: "rpcs3",
        source: gh("RPCS3/rpcs3-binaries-win", "rpcs3-", "_win64_msvc.7z", &[".sha256"]),
        archive: Archive::SevenZ,
        exe: &["rpcs3.exe"],
        platforms: &["ps3"],
        homepage: "https://rpcs3.net/",
        docs: "https://rpcs3.net/quickstart",
        compatibility: Some("https://rpcs3.net/compatibility"),
        license: "GPL-2.0",
        maturity: Maturity::Good,
        max_download: 250 * MB,
        markers: &[],
        requires: None,
        automatic: true,
        games: &[],
        windows_only: false,
        companion: false,
    },
    Package {
        id: "xemu",
        name: "xemu",
        profile_id: "xemu",
        source: gh("xemu-project/xemu", "xemu-win-x86_64-release", ".zip", &["pdb", "dbg"]),
        archive: Archive::Zip,
        exe: &["xemu.exe"],
        platforms: &["xbox"],
        homepage: "https://xemu.app/",
        docs: "https://xemu.app/docs/required-files/",
        compatibility: Some("https://xemu.app/titles/"),
        license: "GPL-2.0",
        maturity: Maturity::Good,
        max_download: 150 * MB,
        markers: &[],
        requires: None,
        automatic: true,
        games: &[],
        windows_only: false,
        companion: false,
    },
    Package {
        id: "xenia",
        name: "Xenia Canary",
        profile_id: "xenia",
        source: gh("xenia-canary/xenia-canary-releases", "xenia_canary_windows", ".zip", &[]),
        archive: Archive::Zip,
        exe: &["xenia_canary.exe"],
        platforms: &["xbox360"],
        homepage: "https://xenia.jp/",
        docs: "https://github.com/xenia-canary/xenia-canary/wiki/Quickstart",
        compatibility: Some("https://github.com/xenia-canary/game-compatibility/issues"),
        license: "BSD-3-Clause",
        maturity: Maturity::Experimental,
        max_download: 100 * MB,
        markers: &[],
        requires: None,
        automatic: true,
        games: &[],
        windows_only: false,
        companion: false,
    },
    Package {
        id: "vita3k",
        name: "Vita3K",
        profile_id: "vita3k",
        source: gh("Vita3K/Vita3K", "windows-latest", ".zip", &["arm64"]),
        archive: Archive::Zip,
        exe: &["Vita3K.exe"],
        platforms: &["vita"],
        homepage: "https://vita3k.org/",
        docs: "https://vita3k.org/quickstart.html",
        compatibility: Some("https://vita3k.org/compatibility.html"),
        license: "GPL-2.0",
        maturity: Maturity::Experimental,
        max_download: 200 * MB,
        markers: &[],
        requires: None,
        automatic: true,
        games: &[],
        windows_only: false,
        companion: false,
    },
    Package {
        id: "shadps4",
        name: "shadPS4",
        profile_id: "shadps4",
        source: gh("shadps4-emu/shadPS4", "shadps4-win64-sdl-", ".zip", &[]),
        archive: Archive::Zip,
        exe: &["shadPS4.exe"],
        platforms: &["ps4"],
        homepage: "https://shadps4.net/",
        docs: "https://github.com/shadps4-emu/shadPS4#readme",
        compatibility: Some("https://github.com/shadps4-compatibility/shadps4-game-compatibility/issues"),
        license: "GPL-2.0",
        maturity: Maturity::Experimental,
        max_download: 200 * MB,
        markers: &[],
        requires: None,
        automatic: true,
        games: &[],
        windows_only: false,
        companion: false,
    },
    // — PS5 et Xbox Series X|S (1.0.45, dépôts vérifiés le 2026-11-30, docs/NEXTGEN.md) —
    Package {
        id: "kytyps5",
        name: "KytyPS5",
        profile_id: "kytyps5",
        // version datée publiée plusieurs fois par jour ; macOS écarté
        source: gh("KytyPS5/KytyPS5", "KytyPS5-", "-Windows-x64.zip", &[]),
        archive: Archive::Zip,
        // l'émulateur lui-même : le lanceur (kyty_launcher) se met à jour seul, iBox ne l'ouvre pas
        exe: &["kyty_emulator.exe"],
        platforms: &["ps5"],
        homepage: "https://github.com/KytyPS5/KytyPS5",
        docs: "https://github.com/KytyPS5/KytyPS5#readme",
        compatibility: Some("https://kytyps5.github.io/"),
        license: "GPL-2.0",
        maturity: Maturity::Experimental,
        max_download: 120 * MB,
        markers: &[],
        requires: None,
        automatic: true,
        games: &[],
        windows_only: false,
        companion: false,
    },
    Package {
        id: "sharpemu",
        name: "SharpEmu",
        profile_id: "sharpemu",
        source: gh("sharpemu/sharpemu", "sharpemu-", "-win-x64.zip", &[]),
        archive: Archive::Zip,
        exe: &["SharpEmu.exe"],
        platforms: &["ps5", "ps4"],
        homepage: "https://sharpemu.app/",
        docs: "https://github.com/sharpemu/sharpemu#readme",
        compatibility: Some("https://sharpemu.app/compatibility/"),
        license: "GPL-2.0",
        maturity: Maturity::Experimental,
        max_download: 250 * MB,
        markers: &[],
        requires: None,
        automatic: true,
        games: &[],
        windows_only: false,
        companion: false,
    },
    Package {
        id: "xsemu",
        name: "XSEmu",
        profile_id: "xsemu",
        // « Core » seulement : le lanceur graphique (XSEmuLauncher, 62 Mo) ne sert pas à iBox
        source: gh("zortos293/XSEmu", "XSEmuCore-windows.zip", "XSEmuCore-windows.zip", &[]),
        archive: Archive::Zip,
        exe: &["XSEmu.exe"],
        platforms: &["xboxseries"],
        homepage: "https://github.com/zortos293/XSEmu",
        docs: "https://github.com/zortos293/XSEmu#requirements",
        compatibility: None,
        license: "GPL-3.0",
        maturity: Maturity::Experimental,
        max_download: 100 * MB,
        markers: &[],
        requires: None,
        automatic: true,
        games: &[],
        windows_only: true,
        companion: false,
    },
    Package {
        id: "victory-nvidia",
        name: "VIctory-NVIDIA",
        profile_id: "victory",
        // programme publié seul (victory.exe), sans archive
        source: gh("trustno1-coder/VIctory-NVIDIA", "victory.exe", "victory.exe", &[]),
        archive: Archive::Exe,
        exe: &["victory.exe"],
        platforms: &["xboxseries"],
        homepage: "https://github.com/trustno1-coder/VIctory-NVIDIA",
        docs: "https://github.com/trustno1-coder/VIctory-NVIDIA#readme",
        compatibility: None,
        license: "GPL-3.0",
        maturity: Maturity::Experimental,
        max_download: 80 * MB,
        markers: &[],
        requires: None,
        automatic: true,
        // Grand Theft Auto VI : TitleId de MicrosoftGame.config (SCID …00007952987a de VIctory)
        games: &["7952987A"],
        windows_only: true,
        companion: false,
    },
    Package {
        id: "foxhound",
        name: "Foxhound",
        profile_id: "foxhound",
        source: gh("readmet3xt-lab/foxhound", "foxhound-windows-x64.zip", "foxhound-windows-x64.zip", &[]),
        archive: Archive::Zip,
        exe: &["Foxhound.exe"],
        platforms: &["xboxseries"],
        homepage: "https://github.com/readmet3xt-lab/foxhound",
        docs: "https://github.com/readmet3xt-lab/foxhound#readme",
        compatibility: None,
        license: "GPL-3.0",
        maturity: Maturity::Experimental,
        max_download: 60 * MB,
        markers: &[],
        requires: None,
        automatic: true,
        games: &["7952987A"],
        windows_only: true,
        companion: false,
    },
    // — Jouer depuis sa console : programmes séparés, ouverts seuls —
    Package {
        id: "chiaki-ng",
        name: "chiaki-ng",
        profile_id: "chiaki",
        // version portable (l'installeur demanderait les droits d'administrateur)
        source: gh("chiaki-ng/chiaki-ng", "chiaki-ng-win_x64-MSYS2-portable-", ".zip", &[]),
        archive: Archive::Zip,
        exe: &["chiaki.exe"],
        platforms: &[],
        homepage: "https://streetpea.github.io/chiaki-ng/",
        docs: "https://streetpea.github.io/chiaki-ng/setup/",
        compatibility: None,
        license: "AGPL-3.0",
        maturity: Maturity::Good,
        max_download: 300 * MB,
        markers: &[],
        requires: None,
        automatic: true,
        games: &[],
        windows_only: false,
        companion: true,
    },
    Package {
        id: "greenlight",
        name: "Greenlight",
        profile_id: "greenlight",
        source: gh("unknownskl/greenlight", "Greenlight-", "-win.zip", &[]),
        archive: Archive::Zip,
        exe: &["Greenlight.exe"],
        platforms: &[],
        homepage: "https://github.com/unknownskl/greenlight",
        docs: "https://github.com/unknownskl/greenlight#readme",
        compatibility: None,
        license: "MIT",
        maturity: Maturity::Good,
        max_download: 400 * MB,
        markers: &[],
        requires: None,
        automatic: true,
        games: &[],
        windows_only: false,
        companion: true,
    },
    Package {
        id: "flycast",
        name: "Flycast",
        profile_id: "flycast",
        source: gh("flyinghead/flycast", "flycast-win64-", ".zip", &[]),
        archive: Archive::Zip,
        exe: &["flycast.exe"],
        platforms: &["dreamcast"],
        homepage: "https://github.com/flyinghead/flycast",
        docs: "https://github.com/flyinghead/flycast/wiki",
        compatibility: None,
        license: "GPL-2.0",
        maturity: Maturity::Mature,
        max_download: 100 * MB,
        markers: &[],
        requires: None,
        automatic: true,
        games: &[],
        windows_only: false,
        companion: false,
    },
    Package {
        id: "stella",
        name: "Stella",
        profile_id: "stella",
        source: gh("stella-emu/stella", "Stella-", "-windows.zip", &[]),
        archive: Archive::Zip,
        exe: &["Stella.exe"],
        platforms: &["atari2600"],
        homepage: "https://stella-emu.github.io/",
        docs: "https://stella-emu.github.io/docs/index.html",
        compatibility: None,
        license: "GPL-2.0",
        maturity: Maturity::Mature,
        max_download: 60 * MB,
        markers: &[],
        requires: None,
        automatic: true,
        games: &[],
        windows_only: false,
        companion: false,
    },
    Package {
        id: "retroarch",
        name: "RetroArch",
        profile_id: "retroarch",
        source: Source::RetroArch,
        archive: Archive::SevenZ,
        exe: &["retroarch.exe"],
        platforms: &["megadrive", "mastersystem", "gamegear", "saturn", "arcade", "ps1", "ps2", "nes", "snes", "n64", "gb", "gbc", "gba", "ds", "3ds", "psp", "dreamcast", "atari2600", "jaguar"],
        homepage: "https://www.retroarch.com/",
        docs: "https://docs.libretro.com/",
        compatibility: None,
        license: "GPL-3.0",
        maturity: Maturity::Mature,
        max_download: 450 * MB,
        markers: &[],
        requires: None,
        automatic: true,
        games: &[],
        windows_only: false,
        companion: false,
    },
    Package {
        id: "core-genesis-plus-gx",
        name: "Genesis Plus GX",
        profile_id: "retroarch",
        source: Source::LibretroCore { file: "genesis_plus_gx_libretro.dll" },
        archive: Archive::Zip,
        exe: &[],
        platforms: &["megadrive", "mastersystem", "gamegear"],
        homepage: "https://github.com/libretro/Genesis-Plus-GX",
        docs: "https://docs.libretro.com/library/genesis_plus_gx/",
        compatibility: None,
        license: "Non commerciale (licence Genesis Plus GX)",
        maturity: Maturity::Mature,
        max_download: 40 * MB,
        markers: &[],
        requires: Some("retroarch"),
        automatic: true,
        games: &[],
        windows_only: false,
        companion: false,
    },
    Package {
        id: "core-beetle-saturn",
        name: "Beetle Saturn",
        profile_id: "retroarch",
        source: Source::LibretroCore { file: "mednafen_saturn_libretro.dll" },
        archive: Archive::Zip,
        exe: &[],
        platforms: &["saturn"],
        homepage: "https://github.com/libretro/beetle-saturn-libretro",
        docs: "https://docs.libretro.com/library/beetle_saturn/",
        compatibility: None,
        license: "GPL-2.0",
        maturity: Maturity::Good,
        max_download: 40 * MB,
        markers: &[],
        requires: Some("retroarch"),
        automatic: true,
        games: &[],
        windows_only: false,
        companion: false,
    },
    Package {
        id: "core-fbneo",
        name: "FinalBurn Neo",
        profile_id: "retroarch",
        source: Source::LibretroCore { file: "fbneo_libretro.dll" },
        archive: Archive::Zip,
        exe: &[],
        platforms: &["arcade"],
        homepage: "https://github.com/finalburnneo/FBNeo",
        docs: "https://docs.libretro.com/library/fbneo/",
        compatibility: None,
        license: "Non commerciale (licence FBNeo)",
        maturity: Maturity::Mature,
        max_download: 80 * MB,
        markers: &[],
        requires: Some("retroarch"),
        automatic: true,
        games: &[],
        windows_only: false,
        companion: false,
    },
    // Cœurs sans BIOS (0.1.72) : le BIOS de la console est remplacé par une
    // réimplémentation libre (HLE), rien à extraire d'une console.
    Package {
        id: "core-play",
        name: "Play!",
        profile_id: "retroarch",
        source: Source::LibretroCore { file: "play_libretro.dll" },
        archive: Archive::Zip,
        exe: &[],
        platforms: &["ps2"],
        homepage: "https://purei.org/",
        docs: "https://docs.libretro.com/library/play/",
        compatibility: Some("https://playcompatibility.com/"),
        license: "BSD-2-Clause",
        maturity: Maturity::Good,
        max_download: 60 * MB,
        markers: &[],
        requires: Some("retroarch"),
        automatic: true,
        games: &[],
        windows_only: false,
        companion: false,
    },
    Package {
        id: "core-pcsx-rearmed",
        name: "PCSX ReARMed",
        profile_id: "retroarch",
        source: Source::LibretroCore { file: "pcsx_rearmed_libretro.dll" },
        archive: Archive::Zip,
        exe: &[],
        platforms: &["ps1"],
        homepage: "https://github.com/libretro/pcsx_rearmed",
        docs: "https://docs.libretro.com/library/pcsx_rearmed/",
        compatibility: None,
        license: "GPL-2.0",
        maturity: Maturity::Mature,
        max_download: 40 * MB,
        markers: &[],
        requires: Some("retroarch"),
        automatic: true,
        games: &[],
        windows_only: false,
        companion: false,
    },
    Package {
        id: "core-yabause",
        name: "Yabause",
        profile_id: "retroarch",
        source: Source::LibretroCore { file: "yabause_libretro.dll" },
        archive: Archive::Zip,
        exe: &[],
        platforms: &["saturn"],
        homepage: "https://github.com/libretro/yabause",
        docs: "https://docs.libretro.com/library/yabause/",
        compatibility: None,
        license: "GPL-2.0",
        maturity: Maturity::Good,
        max_download: 40 * MB,
        markers: &[],
        requires: Some("retroarch"),
        automatic: true,
        games: &[],
        windows_only: false,
        companion: false,
    },
    // cœurs libretro ajoutés le 10/12/2026 (une alternative par console, installés tout seuls)
    Package {
        id: "core-snes9x",
        name: "Snes9x",
        profile_id: "retroarch",
        source: Source::LibretroCore { file: "snes9x_libretro.dll" },
        archive: Archive::Zip,
        exe: &[],
        platforms: &["snes"],
        homepage: "https://github.com/libretro/snes9x",
        docs: "https://docs.libretro.com/library/snes9x/",
        compatibility: None,
        license: "Non commerciale (licence Snes9x)",
        maturity: Maturity::Mature,
        max_download: 20 * MB,
        markers: &[],
        requires: Some("retroarch"),
        automatic: true,
        games: &[],
        windows_only: false,
        companion: false,
    },
    Package {
        id: "core-bsnes",
        name: "bsnes",
        profile_id: "retroarch",
        source: Source::LibretroCore { file: "bsnes_libretro.dll" },
        archive: Archive::Zip,
        exe: &[],
        platforms: &["snes"],
        homepage: "https://github.com/libretro/bsnes-libretro",
        docs: "https://docs.libretro.com/library/bsnes_accuracy/",
        compatibility: None,
        license: "GPL-3.0",
        maturity: Maturity::Mature,
        max_download: 20 * MB,
        markers: &[],
        requires: Some("retroarch"),
        automatic: true,
        games: &[],
        windows_only: false,
        companion: false,
    },
    Package {
        id: "core-mesen",
        name: "Mesen",
        profile_id: "retroarch",
        source: Source::LibretroCore { file: "mesen_libretro.dll" },
        archive: Archive::Zip,
        exe: &[],
        platforms: &["nes"],
        homepage: "https://github.com/SourMesen/Mesen",
        docs: "https://docs.libretro.com/library/mesen/",
        compatibility: None,
        license: "GPL-3.0",
        maturity: Maturity::Mature,
        max_download: 20 * MB,
        markers: &[],
        requires: Some("retroarch"),
        automatic: true,
        games: &[],
        windows_only: false,
        companion: false,
    },
    Package {
        id: "core-nestopia",
        name: "Nestopia UE",
        profile_id: "retroarch",
        source: Source::LibretroCore { file: "nestopia_libretro.dll" },
        archive: Archive::Zip,
        exe: &[],
        platforms: &["nes"],
        homepage: "https://github.com/libretro/nestopia",
        docs: "https://docs.libretro.com/library/nestopia_ue/",
        compatibility: None,
        license: "GPL-2.0",
        maturity: Maturity::Mature,
        max_download: 20 * MB,
        markers: &[],
        requires: Some("retroarch"),
        automatic: true,
        games: &[],
        windows_only: false,
        companion: false,
    },
    Package {
        id: "core-mupen64plus-next",
        name: "Mupen64Plus-Next",
        profile_id: "retroarch",
        source: Source::LibretroCore { file: "mupen64plus_next_libretro.dll" },
        archive: Archive::Zip,
        exe: &[],
        platforms: &["n64"],
        homepage: "https://github.com/libretro/mupen64plus-libretro-nx",
        docs: "https://docs.libretro.com/library/mupen64plus/",
        compatibility: None,
        license: "GPL-2.0",
        maturity: Maturity::Good,
        max_download: 40 * MB,
        markers: &[],
        requires: Some("retroarch"),
        automatic: true,
        games: &[],
        windows_only: false,
        companion: false,
    },
    Package {
        id: "core-gambatte",
        name: "Gambatte",
        profile_id: "retroarch",
        source: Source::LibretroCore { file: "gambatte_libretro.dll" },
        archive: Archive::Zip,
        exe: &[],
        platforms: &["gb", "gbc"],
        homepage: "https://github.com/libretro/gambatte-libretro",
        docs: "https://docs.libretro.com/library/gambatte/",
        compatibility: None,
        license: "GPL-2.0",
        maturity: Maturity::Mature,
        max_download: 10 * MB,
        markers: &[],
        requires: Some("retroarch"),
        automatic: true,
        games: &[],
        windows_only: false,
        companion: false,
    },
    Package {
        id: "core-mgba",
        name: "mGBA (libretro)",
        profile_id: "retroarch",
        source: Source::LibretroCore { file: "mgba_libretro.dll" },
        archive: Archive::Zip,
        exe: &[],
        platforms: &["gba", "gb", "gbc"],
        homepage: "https://github.com/libretro/mgba",
        docs: "https://docs.libretro.com/library/mgba/",
        compatibility: None,
        license: "MPL-2.0",
        maturity: Maturity::Mature,
        max_download: 15 * MB,
        markers: &[],
        requires: Some("retroarch"),
        automatic: true,
        games: &[],
        windows_only: false,
        companion: false,
    },
    Package {
        id: "core-melondsds",
        name: "melonDS DS",
        profile_id: "retroarch",
        source: Source::LibretroCore { file: "melondsds_libretro.dll" },
        archive: Archive::Zip,
        exe: &[],
        platforms: &["ds"],
        homepage: "https://github.com/JesseTG/melonds-ds",
        docs: "https://docs.libretro.com/library/melonds_ds/",
        compatibility: None,
        license: "GPL-3.0",
        maturity: Maturity::Good,
        max_download: 30 * MB,
        markers: &[],
        requires: Some("retroarch"),
        automatic: true,
        games: &[],
        windows_only: false,
        companion: false,
    },
    Package {
        id: "core-citra",
        name: "Citra (libretro)",
        profile_id: "retroarch",
        source: Source::LibretroCore { file: "citra_libretro.dll" },
        archive: Archive::Zip,
        exe: &[],
        platforms: &["3ds"],
        homepage: "https://github.com/libretro/citra",
        docs: "https://docs.libretro.com/library/citra/",
        compatibility: None,
        license: "GPL-2.0",
        maturity: Maturity::Good,
        max_download: 60 * MB,
        markers: &[],
        requires: Some("retroarch"),
        automatic: true,
        games: &[],
        windows_only: false,
        companion: false,
    },
    Package {
        id: "core-beetle-psx-hw",
        name: "Beetle PSX HW",
        profile_id: "retroarch",
        source: Source::LibretroCore { file: "mednafen_psx_hw_libretro.dll" },
        archive: Archive::Zip,
        exe: &[],
        platforms: &["ps1"],
        homepage: "https://github.com/libretro/beetle-psx-libretro",
        docs: "https://docs.libretro.com/library/beetle_psx_hw/",
        compatibility: None,
        license: "GPL-2.0",
        maturity: Maturity::Mature,
        max_download: 30 * MB,
        markers: &[],
        requires: Some("retroarch"),
        automatic: true,
        games: &[],
        windows_only: false,
        companion: false,
    },
    Package {
        id: "core-picodrive",
        name: "PicoDrive",
        profile_id: "retroarch",
        source: Source::LibretroCore { file: "picodrive_libretro.dll" },
        archive: Archive::Zip,
        exe: &[],
        platforms: &["megadrive", "mastersystem", "gamegear"],
        homepage: "https://github.com/libretro/picodrive",
        docs: "https://docs.libretro.com/library/picodrive/",
        compatibility: None,
        license: "Non commerciale (licence PicoDrive)",
        maturity: Maturity::Mature,
        max_download: 10 * MB,
        markers: &[],
        requires: Some("retroarch"),
        automatic: true,
        games: &[],
        windows_only: false,
        companion: false,
    },
    Package {
        id: "core-flycast",
        name: "Flycast (libretro)",
        profile_id: "retroarch",
        source: Source::LibretroCore { file: "flycast_libretro.dll" },
        archive: Archive::Zip,
        exe: &[],
        platforms: &["dreamcast"],
        homepage: "https://github.com/flyinghead/flycast",
        docs: "https://docs.libretro.com/library/flycast/",
        compatibility: None,
        license: "GPL-2.0",
        maturity: Maturity::Mature,
        max_download: 30 * MB,
        markers: &[],
        requires: Some("retroarch"),
        automatic: true,
        games: &[],
        windows_only: false,
        companion: false,
    },
    Package {
        id: "core-stella",
        name: "Stella (libretro)",
        profile_id: "retroarch",
        source: Source::LibretroCore { file: "stella_libretro.dll" },
        archive: Archive::Zip,
        exe: &[],
        platforms: &["atari2600"],
        homepage: "https://github.com/stella-emu/stella",
        docs: "https://docs.libretro.com/library/stella/",
        compatibility: None,
        license: "GPL-2.0",
        maturity: Maturity::Mature,
        max_download: 10 * MB,
        markers: &[],
        requires: Some("retroarch"),
        automatic: true,
        games: &[],
        windows_only: false,
        companion: false,
    },
    Package {
        id: "core-virtualjaguar",
        name: "Virtual Jaguar",
        profile_id: "retroarch",
        source: Source::LibretroCore { file: "virtualjaguar_libretro.dll" },
        archive: Archive::Zip,
        exe: &[],
        platforms: &["jaguar"],
        homepage: "https://github.com/libretro/virtualjaguar-libretro",
        docs: "https://docs.libretro.com/library/virtual_jaguar/",
        compatibility: None,
        license: "GPL-3.0",
        maturity: Maturity::Experimental,
        max_download: 10 * MB,
        markers: &[],
        requires: Some("retroarch"),
        automatic: true,
        games: &[],
        windows_only: false,
        companion: false,
    },
    Package {
        id: "core-mame2003-plus",
        name: "MAME 2003-Plus",
        profile_id: "retroarch",
        source: Source::LibretroCore { file: "mame2003_plus_libretro.dll" },
        archive: Archive::Zip,
        exe: &[],
        platforms: &["arcade"],
        homepage: "https://github.com/libretro/mame2003-plus-libretro",
        docs: "https://docs.libretro.com/library/mame2003_plus/",
        compatibility: None,
        license: "Non commerciale (licence MAME)",
        maturity: Maturity::Mature,
        max_download: 60 * MB,
        markers: &[],
        requires: Some("retroarch"),
        automatic: true,
        games: &[],
        windows_only: false,
        companion: false,
    },
    Package {
        id: "bigpemu",
        name: "BigPEmu",
        profile_id: "bigpemu",
        source: Source::Manual,
        archive: Archive::Zip,
        exe: &["BigPEmu.exe"],
        platforms: &["jaguar"],
        homepage: "https://www.richwhitehouse.com/jaguar/",
        docs: "https://www.richwhitehouse.com/jaguar/index.php?content=faq",
        compatibility: None,
        license: "Propriétaire, gratuit",
        maturity: Maturity::Mature,
        max_download: 0,
        markers: &[],
        requires: None,
        automatic: false,
        games: &[],
        windows_only: false,
        companion: false,
    },
    Package {
        id: "mame",
        name: "MAME",
        profile_id: "mame",
        source: Source::Manual,
        archive: Archive::SevenZ,
        exe: &["mame.exe"],
        platforms: &["arcade"],
        homepage: "https://www.mamedev.org/",
        docs: "https://docs.mamedev.org/",
        compatibility: None,
        license: "GPL-2.0+",
        maturity: Maturity::Mature,
        max_download: 0,
        markers: &[],
        requires: None,
        automatic: false,
        games: &[],
        windows_only: false,
        companion: false,
    },
];

pub fn package(id: &str) -> Option<&'static Package> {
    PACKAGES.iter().find(|p| p.id == id)
}

/// Linux (Steam Deck) : AppImage x86_64 publiée telle quelle dans la release officielle.
/// Relevé le 2026-11-18 sur la dernière release de chaque dépôt (noms exacts dans le test
/// `appimages_linux_officielles`). Les autres paquets (archives contenant l'AppImage, Flatpak
/// seulement, pas de version Linux) restent à installer à la main : Discover, EmuDeck.
pub const LINUX: &[(&str, Source)] = &[
    ("ppsspp", gh("hrydgard/ppsspp", "PPSSPP-", "-anylinux-x86_64.AppImage", &[])),
    ("duckstation", gh("stenzek/duckstation", "DuckStation-x64.AppImage", "DuckStation-x64.AppImage", &[])),
    ("pcsx2", gh("PCSX2/pcsx2", "pcsx2-", "-linux-appimage-x64-Qt.AppImage", &[])),
    ("cemu", gh("cemu-project/Cemu", "Cemu-", "-x86_64.AppImage", &[])),
    ("azahar", gh("azahar-emu/azahar", "azahar.AppImage", "azahar.AppImage", &[])),
    (
        "eden",
        // version optimisée pour le Steam Deck publiée par Eden
        Source::Forgejo {
            base: "https://git.eden-emu.dev",
            repo: "eden-emu/eden",
            asset: AssetMatch { starts: "Eden-Linux-", ends: "-steamdeck-gcc-standard.AppImage", excludes: &[] },
        },
    ),
    ("lichii", gh("zortos293/Lichii", "lichii-linux-x86_64", ".AppImage", &["pgo"])),
    ("fritchii", gh_pre("Frizti/Fritchii", "Fritchii-", "-Linux-x86_64.AppImage", &[])),
    ("mgba", gh("mgba-emu/mgba", "mGBA-", "-appimage-x64.appimage", &[])),
    ("rmg", gh("Rosalie241/RMG", "RMG-Portable-Linux64-", ".AppImage", &[])),
    ("rpcs3", gh("RPCS3/rpcs3-binaries-linux", "rpcs3-", "_linux64.AppImage", &[".sha256"])),
    ("xemu", gh("xemu-project/xemu", "xemu-", "-x86_64.AppImage", &["dbg"])),
    ("vita3k", gh("Vita3K/Vita3K", "Vita3K-x86_64.AppImage", "Vita3K-x86_64.AppImage", &[])),
    ("flycast", gh("flyinghead/flycast", "flycast-x86_64-", ".AppImage", &[])),
    // programme Linux officiel dans une archive (zip ou tar.xz), rendu exécutable à l'installation
    ("mesen", gh("SourMesen/Mesen2", "Mesen_", "_Linux_x64.zip", &[])),
    ("xenia", gh("xenia-canary/xenia-canary-releases", "xenia_canary_linux", ".xz", &[])),
    // .tar.gz officiels (relevés le 2026-11-30)
    ("kytyps5", gh("KytyPS5/KytyPS5", "KytyPS5-", "-Linux-x86_64.tar.gz", &[])),
    ("sharpemu", gh("sharpemu/sharpemu", "sharpemu-", "-linux-x64.tar.gz", &[])),
    // AppImages des applications compagnes (chiaki-ng nomme la sienne « .AppImage_x86_64 »)
    ("chiaki-ng", gh("chiaki-ng/chiaki-ng", "chiaki-ng.AppImage_x86_64", "chiaki-ng.AppImage_x86_64", &[])),
    ("greenlight", gh("unknownskl/greenlight", "Greenlight-", ".AppImage", &["arm64", "aarch64"])),
    // pas d'AppImage simple : application Flathub (boutique du Steam Deck), voir flatpak.rs
    ("dolphin", Source::Flathub { app: "org.DolphinEmu.dolphin-emu" }),
    ("retroarch", Source::Flathub { app: "org.libretro.RetroArch" }),
    ("melonds", Source::Flathub { app: "net.kuribo64.melonDS" }),
    ("shadps4", Source::Flathub { app: "net.shadps4.shadPS4" }),
    ("sameboy", Source::Flathub { app: "io.github.sameboy.SameBoy" }),
    ("stella", Source::Flathub { app: "io.github.stella_emu.Stella" }),
    ("mame", Source::Flathub { app: "org.mamedev.MAME" }),
];

/// Source Linux d'un paquet (AppImage officielle), s'il en a une.
pub fn linux_source(id: &str) -> Option<Source> {
    LINUX.iter().find(|(p, _)| *p == id).map(|(_, s)| *s)
}

/// Le paquet tel qu'il s'installe sur ce système : sous Linux, source AppImage et
/// installation automatique seulement s'il en a une.
pub fn for_this_system(pkg: &Package) -> Package {
    let mut p = *pkg;
    // XSEmu, VIctory-NVIDIA, Foxhound : programmes Windows, jamais installés ailleurs
    if p.windows_only && !cfg!(windows) {
        p.source = Source::Manual;
        p.automatic = false;
        return p;
    }
    // cœurs libretro : même serveur officiel sous Linux (version .so), voir download.rs
    if !cfg!(windows) && !matches!(p.source, Source::LibretroCore { .. }) {
        match linux_source(p.id) {
            Some(src) => p.source = src,
            None => {
                p.source = Source::Manual;
                p.automatic = false;
            }
        }
    }
    p
}

/// Hôtes officiels autorisés (téléchargement et redirections).
pub const ALLOWED_HOSTS: &[&str] = &[
    "api.github.com",
    "github.com",
    "objects.githubusercontent.com",
    "release-assets.githubusercontent.com",
    "dolphin-emu.org",
    "dl.dolphin-emu.org",
    "buildbot.libretro.com",
    "git.eden-emu.dev",
    "stable.eden-emu.dev",
];

pub fn host_allowed(url: &reqwest::Url) -> bool {
    url.scheme() == "https" && url.host_str().is_some_and(|h| ALLOWED_HOSTS.contains(&h))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn identifiants_uniques_et_profils_connus() {
        let mut ids: Vec<&str> = PACKAGES.iter().map(|p| p.id).collect();
        ids.sort();
        ids.dedup();
        assert_eq!(ids.len(), PACKAGES.len());
        for p in PACKAGES {
            assert_eq!(crate::launcher::profiles::profile(p.profile_id).id, p.profile_id, "profil manquant pour {}", p.id);
            if let Some(r) = p.requires {
                assert!(package(r).is_some());
            }
        }
    }

    #[test]
    fn noms_de_fichiers_des_releases_reelles() {
        let pick = |id: &str| match package(id).unwrap().source {
            Source::GitHub { asset, .. } | Source::Forgejo { asset, .. } => asset,
            _ => unreachable!(),
        };
        // Eden v0.2.1 (git.eden-emu.dev) : un seul fichier Windows x64 standard
        assert!(pick("eden").matches("Eden-Windows-v0.2.1-amd64-msvc-standard.zip"));
        for other in ["Eden-Windows-v0.2.1-amd64-clang-pgo.zip", "Eden-Windows-v0.2.1-amd64-gcc-standard.zip", "Eden-Windows-v0.2.1-arm64-clang-standard.zip", "Eden-Windows-v0.2.1-rog-ally-gcc-standard.zip", "Eden-Windows-v0.2.0-rc2-mingw-amd64-gcc-standard.zip"] {
            assert!(!pick("eden").matches(other), "{other}");
        }
        assert!(pick("ppsspp").matches("PPSSPP-v1.20.4-Windows-x64.zip"));
        assert!(!pick("ppsspp").matches("PPSSPP-v1.20.4-Windows-ARM64.zip"));
        assert!(pick("pcsx2").matches("pcsx2-v2.9.181-windows-x64-Qt.7z"));
        assert!(!pick("pcsx2").matches("pcsx2-v2.9.181-windows-x64-Qt-symbols.7z"));
        assert!(pick("azahar").matches("azahar-windows-msvc-2126.2.zip"));
        assert!(!pick("azahar").matches("azahar-windows-msvc-2126.2-installer.exe"));
        assert!(pick("rpcs3").matches("rpcs3-v0.0.43-20607-fb6737b1_win64_msvc.7z"));
        assert!(!pick("rpcs3").matches("rpcs3-v0.0.43-20607-fb6737b1_win64_msvc.7z.sha256"));
        assert!(pick("xenia").matches("xenia_canary_windows_.zip"));
        assert!(pick("xemu").matches("xemu-win-x86_64-release.zip"));
        assert!(!pick("xemu").matches("xemu-0.8.139-windows-x86_64-pdb.zip"));
        assert!(pick("duckstation").matches("duckstation-windows-x64-release.zip"));
        assert!(!pick("duckstation").matches("duckstation-windows-x64-sse2-release.zip"));
        assert!(pick("melonds").matches("melonDS-1.1-windows-x86_64.zip"));
        assert!(pick("vita3k").matches("windows-latest.zip"));
        assert!(!pick("vita3k").matches("windows-arm64-latest.zip"));
        assert!(pick("lichii").matches("lichii-windows-x86_64.zip"));
        assert!(!pick("lichii").matches("lichii-windows-x86_64-pgo.zip"));
        assert!(!pick("lichii").matches("lichii-linux-x86_64.tar.gz"));
        assert!(pick("fritchii").matches("Fritchii-v5.8.4-Windows-x64.zip"));
        assert!(!pick("fritchii").matches("Fritchii-v5.8.4-debug-symbols-not-needed-to-play.zip"));
    }

    #[test]
    fn versions_specialisees_pour_des_jeux() {
        // seules les préversions de Fritchii sont acceptées ; les autres restent stables
        for p in PACKAGES {
            if let Source::GitHub { prerelease, .. } = p.source {
                assert_eq!(prerelease, p.id == "fritchii", "{}", p.id);
            }
            for g in p.games {
                // Switch : identifiant de 16 chiffres hexadécimaux ; Xbox Series : TitleId de 8 ;
                // PlayStation : PPSA01234 / CUSA01234
                let hex = |n: usize| g.len() == n && g.chars().all(|c| c.is_ascii_hexdigit() && !c.is_ascii_lowercase());
                assert!(hex(16) || hex(8) || crate::scanner::folder_game::valid_title_id(g), "{g}");
            }
        }
        assert_eq!(package("fritchii").unwrap().games, &["0400486024DEC000"]);
        // Grand Theft Auto VI (Xbox Series) : VIctory-NVIDIA et Foxhound, jamais émulateurs de la console
        for id in ["victory-nvidia", "foxhound"] {
            let p = package(id).unwrap();
            assert_eq!((p.games, p.windows_only, p.platforms), (&["7952987A"][..], true, &["xboxseries"][..]), "{id}");
        }
    }

    /// Projets à ne jamais proposer (faux émulateurs, copies, miroirs : voir docs/NEXTGEN.md).
    #[test]
    fn depots_interdits_absents() {
        let banned = ["rainer32303", "tankglalearn60", "shadps5", "anyps5", "marvisak", "scarlettport", "anyxboxx", "anybox"];
        let sources = PACKAGES.iter().map(|p| p.source).chain(LINUX.iter().map(|(_, s)| *s));
        for s in sources {
            if let Source::GitHub { repo, .. } = s {
                let r = repo.to_ascii_lowercase();
                assert!(!banned.iter().any(|b| r.contains(b)), "{repo}");
            }
        }
        for p in PACKAGES {
            for u in [Some(p.homepage), Some(p.docs), p.compatibility].into_iter().flatten() {
                assert!(u.starts_with("https://") && !banned.iter().any(|b| u.to_ascii_lowercase().contains(b)), "{u}");
            }
        }
    }

    #[test]
    fn programmes_windows_seulement() {
        let only: Vec<&str> = PACKAGES.iter().filter(|p| p.windows_only).map(|p| p.id).collect();
        assert_eq!(only, ["xsemu", "victory-nvidia", "foxhound"]);
        for id in &only {
            assert!(linux_source(id).is_none(), "{id}");
            let p = for_this_system(package(id).unwrap());
            assert_eq!(p.automatic, cfg!(windows), "{id}");
        }
        // applications compagnes : jamais d'émulateur de console
        for p in PACKAGES.iter().filter(|p| p.companion) {
            assert!(p.platforms.is_empty() && p.games.is_empty(), "{}", p.id);
        }
    }

    #[test]
    fn fichiers_des_releases_ps5_et_xbox() {
        let pick = |id: &str| match package(id).unwrap().source {
            Source::GitHub { asset, .. } => asset,
            _ => unreachable!(),
        };
        // noms relevés le 2026-11-30 dans la dernière release de chaque dépôt
        assert!(pick("kytyps5").matches("KytyPS5-2026-11-30-8b857b3-Windows-x64.zip"));
        assert!(!pick("kytyps5").matches("KytyPS5-2026-11-30-8b857b3-macOS-x86_64.zip"));
        assert!(!pick("kytyps5").matches("KytyPS5-2026-11-30-8b857b3-Linux-x86_64.tar.gz"));
        assert!(pick("sharpemu").matches("sharpemu-0.0.8-release.2-win-x64.zip"));
        assert!(!pick("sharpemu").matches("sharpemu-0.0.8-release.2-linux-x64.tar.gz"));
        assert!(pick("xsemu").matches("XSEmuCore-windows.zip"));
        for other in ["XSEmuLauncher-windows.zip", "XSEmu.exe", "xsemu-manifest.json"] {
            assert!(!pick("xsemu").matches(other), "{other}");
        }
        assert!(pick("victory-nvidia").matches("victory.exe"));
        assert_eq!(package("victory-nvidia").unwrap().archive, Archive::Exe);
        assert!(pick("foxhound").matches("foxhound-windows-x64.zip"));
        assert!(pick("chiaki-ng").matches("chiaki-ng-win_x64-MSYS2-portable-1.10.1.zip"));
        for other in ["chiaki-ng-win_arm64-MSYS2-portable-1.10.1.zip", "chiaki-ng-win_x64-MSYS2-installer.exe"] {
            assert!(!pick("chiaki-ng").matches(other), "{other}");
        }
        assert!(pick("greenlight").matches("Greenlight-2.4.2-win.zip"));
        assert!(!pick("greenlight").matches("Greenlight-Setup-2.4.2.exe"));
    }

    #[test]
    fn seules_les_sources_officielles_en_https() {
        assert!(host_allowed(&"https://github.com/a/b".parse().unwrap()));
        assert!(!host_allowed(&"http://github.com/a/b".parse().unwrap()));
        assert!(!host_allowed(&"https://github.com.evil.io/a".parse().unwrap()));
        assert!(!host_allowed(&"https://example.com/x.zip".parse().unwrap()));
    }

    /// Noms relevés le 2026-11-18 dans la dernière release de chaque dépôt : (paquet, retenu,
    /// fichiers voisins à écarter).
    #[test]
    fn appimages_linux_officielles() {
        let cases: &[(&str, &str, &[&str])] = &[
            ("ppsspp", "PPSSPP-v1.20.4-anylinux-x86_64.AppImage", &["PPSSPP-v1.20.4-anylinux-aarch64.AppImage", "PPSSPP-v1.20.4-anylinux-x86_64.AppImage.zsync"]),
            ("duckstation", "DuckStation-x64.AppImage", &["DuckStation-x64-SSE2.AppImage", "DuckStation-arm64.AppImage"]),
            ("pcsx2", "pcsx2-v2.8.2-linux-appimage-x64-Qt.AppImage", &["pcsx2-v2.8.2-linux-flatpak-x64-Qt.flatpak", "pcsx2-v2.8.2-windows-x64-Qt.7z"]),
            ("cemu", "Cemu-2.6-x86_64.AppImage", &["cemu-2.6-windows-x64.zip"]),
            ("azahar", "azahar.AppImage", &["azahar-libretro-linux-x86_64-2126.2.zip"]),
            ("eden", "Eden-Linux-v0.2.1-steamdeck-gcc-standard.AppImage", &["Eden-Linux-v0.2.1-steamdeck-clang-pgo.AppImage", "Eden-Linux-steamdeck-gcc-standard.AppImage.zsync", "Eden-Linux-v0.2.1-amd64-gcc-standard.AppImage"]),
            ("lichii", "lichii-linux-x86_64.AppImage", &["lichii-linux-x86_64-pgo.AppImage", "lichii-linux-aarch64.AppImage", "lichii-linux-x86_64.tar.gz"]),
            ("fritchii", "Fritchii-v6.1-Linux-x86_64.AppImage", &["Fritchii-v6.1-Linux-x86_64.tar.gz"]),
            ("mgba", "mGBA-0.10.5-appimage-x64.appimage", &["mGBA-0.10.5-appimage-arm64.appimage"]),
            ("rmg", "RMG-Portable-Linux64-v0.9.1.AppImage", &["RMG-Portable-Windows64-v0.9.1.zip"]),
            ("rpcs3", "rpcs3-v0.0.43-20623-0ebb6369_linux64.AppImage", &["rpcs3-v0.0.43-20623-0ebb6369_linux64.AppImage.sha256"]),
            ("xemu", "xemu-0.8.139-x86_64.AppImage", &["xemu-0.8.139-dbg-x86_64.AppImage", "xemu-0.8.139-aarch64.AppImage"]),
            ("vita3k", "Vita3K-x86_64.AppImage", &["Vita3K-x86_64.AppImage.zsync", "Vita3K-aarch64.AppImage"]),
            ("flycast", "flycast-x86_64-2.7.AppImage", &["flycast-win64-2.7.zip"]),
            // archives Linux officielles (relevées le 2026-11-18)
            ("mesen", "Mesen_2.1.1_Linux_x64.zip", &["Mesen_2.1.1_Linux_ARM64.zip", "Mesen_2.1.1_Windows.zip", "Mesen_2.1.1_macOS_x64_Intel.zip"]),
            ("xenia", "xenia_canary_linux.tar_.xz", &["xenia_canary_windows_.zip"]),
            // relevés le 2026-11-30
            ("kytyps5", "KytyPS5-2026-11-30-8b857b3-Linux-x86_64.tar.gz", &["KytyPS5-2026-11-30-8b857b3-Windows-x64.zip", "KytyPS5-2026-11-30-8b857b3-macOS-x86_64.zip"]),
            ("sharpemu", "sharpemu-0.0.8-release.2-linux-x64.tar.gz", &["sharpemu-0.0.8-release.2-win-x64.zip"]),
            ("chiaki-ng", "chiaki-ng.AppImage_x86_64", &["chiaki-ng.AppImage_arm64"]),
            ("greenlight", "Greenlight-2.4.2.AppImage", &["greenlight-desktop_2.4.2_amd64.deb", "greenlight.flatpak"]),
        ];
        let flathub: &[(&str, &str)] = &[
            ("dolphin", "org.DolphinEmu.dolphin-emu"),
            ("retroarch", "org.libretro.RetroArch"),
            ("melonds", "net.kuribo64.melonDS"),
            ("shadps4", "net.shadps4.shadPS4"),
            ("sameboy", "io.github.sameboy.SameBoy"),
            ("stella", "io.github.stella_emu.Stella"),
            ("mame", "org.mamedev.MAME"),
        ];
        assert_eq!(cases.len() + flathub.len(), LINUX.len());
        for (id, app) in flathub {
            assert!(package(id).is_some(), "{id} absent du catalogue");
            assert!(matches!(linux_source(id), Some(Source::Flathub { app: a }) if a == *app), "{id}");
            assert!(super::super::flatpak::valid_app_id(app));
        }
        for (id, good, bad) in cases {
            assert!(package(id).is_some(), "{id} absent du catalogue");
            let asset = match linux_source(id).unwrap() {
                Source::GitHub { asset, .. } | Source::Forgejo { asset, .. } => asset,
                _ => unreachable!(),
            };
            assert!(asset.matches(good), "{id} : {good}");
            for b in *bad {
                assert!(!asset.matches(b), "{id} : {b}");
            }
        }
        // sous Linux, un paquet sans aucune source Linux n'est jamais installé automatiquement
        let manual: Vec<&str> = PACKAGES.iter().filter(|p| p.automatic && !p.id.starts_with("core-") && linux_source(p.id).is_none()).map(|p| p.id).collect();
        for id in &manual {
            assert_eq!(for_this_system(package(id).unwrap()).automatic, cfg!(windows), "{id}");
        }
    }
}
