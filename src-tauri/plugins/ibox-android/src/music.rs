//! Music in the Box sur Android (plugin Tauri `ibox-music`, classe Kotlin `MusicPlugin`,
//! docs/ANDROID.md §30). Appelé par `src-tauri/src/music/ytm.rs`.
//!
//! | Fonction | Rôle |
//! |---|---|
//! | [`IboxMusic::open`] | crée la WebView YouTube Music (pont injecté), la montre ou la cache |
//! | [`IboxMusic::eval`] | évalue du JS dans la page, rend la valeur JSON (comme `eval_with_callback`) |
//! | [`IboxMusic::status`] | page ouverte, montrée, service de lecture actif |
//! | [`IboxMusic::close`] | ferme la page (la musique s'arrête) et le service |
//!
//! Appels bloquants, jamais du fil principal.

#[cfg_attr(feature = "essai", allow(unused_imports))]
use crate::{Error, Result};
use serde::{Deserialize, Serialize};
use tauri::{
    plugin::{Builder, TauriPlugin},
    Manager, Runtime,
};

/// Nom du plugin Tauri (distinct de `ibox-android`).
pub const MUSIC_NAME: &str = "ibox-music";

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MusicStatus {
    /// WebView YouTube Music créée.
    pub open: bool,
    /// Montrée en plein écran par-dessus iBox.
    #[serde(default)]
    pub visible: bool,
    /// Service de lecture (notification) actif.
    #[serde(default)]
    pub service: bool,
}

#[derive(Deserialize)]
struct Evaluated {
    #[serde(default)]
    result: Option<String>,
}

pub struct IboxMusic<R: Runtime> {
    #[cfg(target_os = "android")]
    handle: tauri::plugin::PluginHandle<R>,
    #[cfg(not(target_os = "android"))]
    _marker: std::marker::PhantomData<fn() -> R>,
}

#[cfg(target_os = "android")]
impl<R: Runtime> IboxMusic<R> {
    fn call<T: serde::de::DeserializeOwned>(&self, command: &str, args: impl Serialize) -> Result<T> {
        self.handle.run_mobile_plugin(command, args).map_err(|e| Error::Android(crate::clean(e.to_string())))
    }
}

#[cfg(not(target_os = "android"))]
impl<R: Runtime> IboxMusic<R> {
    fn call<T>(&self, _: &str, _: impl Serialize) -> Result<T> {
        Err(Error::Unsupported)
    }
}

impl<R: Runtime> IboxMusic<R> {
    pub fn status(&self) -> Result<MusicStatus> {
        self.call("status", ())
    }

    /// `bridge` : parse.js + bridge.js ; `back` : texte du bouton de retour.
    pub fn open(&self, visible: bool, bridge: &str, back: &str) -> Result<MusicStatus> {
        self.call("open", serde_json::json!({ "visible": visible, "bridge": bridge, "back": back }))
    }

    /// Valeur JSON de l'expression (`"null"` si la page n'en rend pas).
    pub fn eval(&self, script: &str) -> Result<String> {
        self.call::<Evaluated>("eval", serde_json::json!({ "script": script })).map(|e| e.result.unwrap_or_else(|| "null".into()))
    }

    pub fn close(&self) -> Result<()> {
        self.call::<serde_json::Value>("close", ()).map(|_| ())
    }
}

pub trait IboxMusicExt<R: Runtime> {
    fn ibox_music(&self) -> &IboxMusic<R>;
}

impl<R: Runtime, T: Manager<R>> IboxMusicExt<R> for T {
    fn ibox_music(&self) -> &IboxMusic<R> {
        self.state::<IboxMusic<R>>().inner()
    }
}

/// Plugin Music in the Box (à enregistrer à côté de [`crate::init`]).
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new(MUSIC_NAME)
        .setup(|app, _api| {
            #[cfg(target_os = "android")]
            let plugin = IboxMusic::<R> { handle: _api.register_android_plugin("app.ibox.plugin", "MusicPlugin")? };
            #[cfg(not(target_os = "android"))]
            let plugin = IboxMusic::<R> { _marker: std::marker::PhantomData };
            app.manage(plugin);
            Ok(())
        })
        .build()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn echanges_avec_kotlin() {
        let s: MusicStatus = serde_json::from_str(r#"{"open":true,"visible":false,"service":true}"#).unwrap();
        assert!(s.open && !s.visible && s.service);
        let e: Evaluated = serde_json::from_str(r#"{"result":"\"{\\\"ok\\\":1}\""}"#).unwrap();
        assert_eq!(e.result.as_deref(), Some(r#""{\"ok\":1}""#));
    }
}
