//! iBox Online Multiplayer, première version pour RetroArch. Conception : `docs/ONLINE-MULTIPLAYER.md`.
//!
//! Chaque joueur fait tourner sa copie du jeu ; RetroArch échange les entrées, directement ou par le
//! relais public de libretro. iNetbox ne porte que le salon (quelques Ko).
//!
//! Modules (un lot d'écriture chacun, voir §14 de la conception) :
//! - `types` : formes JSON communes (socle) ; référence `docs/online-multiplayer/fixtures/`.
//! - `fingerprint` : empreinte alignée sur le CRC de RetroArch, cache, recherche chez l'invité.
//! - `compat` : versions de RetroArch et du cœur, manifeste, règles du §7.3.
//! - `profiles` : profils de jeu déclaratifs (`resources/netplay-profiles.json`).
//! - `signed_profiles` : profils plus récents servis par iNetbox, signés (Ed25519), avec cache et repli.
//! - `gate` : porte de l'hôte (sonde, connexion directe UPnP/IPv6/LAN, recopie vers RetroArch) et sonde de l'invité.
//! - `relay` : relais public de libretro (RATS/RATL), branché en dernier, retirable.
//! - `relay_proto`, `relay_link`, `relay_api`, `relay_bridge` : relais iRelay d'iBox (UDP, repli WebSocket),
//!   tickets signés par iNetbox, ponts vers les émulateurs UDP (docs/online-multiplayer/RELAIS.md).
//! - `dolphin` : jeu en ligne par Dolphin (GameCube, Wii) : empreinte du disque, règles, ligne de commande.
//! - `tunnel` : tunnel d'iNetbox des salons Dolphin (UDP local recopié en WebSocket).
//! - `engines` : Flycast, xemu, Azahar, Eden, melonDS (manifeste, empreinte, règles, arguments).
//! - `ppsspp` : jeu en ligne par PPSSPP (PSP, ad hoc) : empreinte, règles, réglages posés puis remis.
//! - `adhoc` : serveur ad hoc (adhocctl + relais postoffice) tenu par l'iBox de l'hôte.
//! - `psp_tunnel` : connexions TCP de PPSSPP portées par le tunnel d'iNetbox.
//! - `lan` : réseau local des salons Dolphin en LAN (client XLink Kai et commutateur Ethernet).
//! - `session`, `commands` (lot orchestration) : machine d'états, iNetbox, ticket signé, RetroArch.

/// Jeu en ligne disponible sur cet appareil (relève des invitations, salons). Android : moteur par
/// moteur (`android::support`, docs/ANDROID.md §40) ; l'interface fait le même tri
/// (`ANDROID_ONLINE` dans `capabilities.ts`).
pub const AVAILABLE: bool = true;

pub mod adhoc;
pub mod android;
pub mod api;
#[cfg(test)]
mod banc_tests;
pub mod commands;
pub mod compat;
pub mod dolphin;
pub mod engines;
pub mod servers;
pub mod wiimmfi;
pub mod ds_wfc;
pub mod fingerprint;
pub mod gate;
pub mod ppsspp;
pub mod ice;
pub mod profiles;
pub mod psp_tunnel;
pub mod ra_lan;
pub mod lan;
pub mod launch;
pub mod relay;
pub mod relay_api;
pub mod relay_bridge;
pub mod relay_link;
pub mod relay_proto;
pub mod session;
pub mod signed_profiles;
pub mod signal;
pub mod ticket;
pub mod tunnel;
pub mod types;
pub mod view;
