//! Assistant de premier démarrage (plugin Tauri `ibox-setup`, classe Kotlin `SetupPlugin`,
//! docs/ANDROID.md §24) : écran d'accueil de la console (rôle « Accueil » d'Android) et
//! autorisation d'installer des applications. Appelé par `src-tauri/src/android_setup.rs`.
//!
//! Comme le reste du plugin : appels bloquants (réponse de Kotlin), jamais depuis le fil principal.

#[cfg_attr(feature = "essai", allow(unused_imports))]
use crate::{Error, Result};
use serde::{Deserialize, Serialize};
use tauri::{
    plugin::{Builder, TauriPlugin},
    Manager, Runtime,
};

/// Nom du plugin Tauri de l'assistant (distinct de `ibox-android`).
pub const SETUP_NAME: &str = "ibox-setup";

/// État de la console pour l'assistant.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SetupStatus {
    pub sdk: u32,
    /// Le rôle « Accueil » existe (Android 10+) ; sinon, la page « Application d'accueil ».
    pub home_role: bool,
    /// iBox est l'écran d'accueil.
    pub home: bool,
    /// iBox peut ouvrir l'installeur d'Android (applis de sources inconnues).
    pub install_apps: bool,
}

pub struct IboxSetup<R: Runtime> {
    #[cfg(target_os = "android")]
    handle: tauri::plugin::PluginHandle<R>,
    #[cfg(not(target_os = "android"))]
    _marker: std::marker::PhantomData<fn() -> R>,
}

#[cfg(target_os = "android")]
impl<R: Runtime> IboxSetup<R> {
    fn call<T: serde::de::DeserializeOwned>(&self, command: &str, args: impl Serialize) -> Result<T> {
        self.handle.run_mobile_plugin(command, args).map_err(|e| Error::Android(crate::clean(e.to_string())))
    }
}

#[cfg(not(target_os = "android"))]
impl<R: Runtime> IboxSetup<R> {
    #[cfg(not(feature = "essai"))]
    fn call<T>(&self, _: &str, _: impl Serialize) -> Result<T> {
        Err(Error::Unsupported)
    }

    #[cfg(feature = "essai")]
    fn call<T: serde::de::DeserializeOwned>(&self, command: &str, args: impl Serialize) -> Result<T> {
        crate::essai::call(command, args)
    }
}

impl<R: Runtime> IboxSetup<R> {
    pub fn status(&self) -> Result<SetupStatus> {
        self.call("setupStatus", ())
    }

    /// Dialogue « Choisir iBox comme application d'accueil » (ou la page d'Android) ; répond au
    /// retour dans iBox.
    pub fn request_home(&self) -> Result<SetupStatus> {
        self.call("requestHome", ())
    }

    /// Page « Application d'accueil » d'Android ; répond au retour dans iBox.
    pub fn home_settings(&self) -> Result<SetupStatus> {
        self.call("openHomeSettings", ())
    }

    /// Page « Installer des applis inconnues » pour iBox ; répond au retour dans iBox.
    pub fn request_install(&self) -> Result<SetupStatus> {
        self.call("requestInstall", ())
    }
}

pub trait IboxSetupExt<R: Runtime> {
    fn ibox_setup(&self) -> &IboxSetup<R>;
}

impl<R: Runtime, T: Manager<R>> IboxSetupExt<R> for T {
    fn ibox_setup(&self) -> &IboxSetup<R> {
        self.state::<IboxSetup<R>>().inner()
    }
}

/// Plugin de l'assistant (à enregistrer à côté de [`crate::init`]).
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new(SETUP_NAME)
        .setup(|app, _api| {
            #[cfg(target_os = "android")]
            let plugin = IboxSetup::<R> { handle: _api.register_android_plugin("app.ibox.plugin", "SetupPlugin")? };
            #[cfg(not(target_os = "android"))]
            let plugin = IboxSetup::<R> { _marker: std::marker::PhantomData };
            app.manage(plugin);
            Ok(())
        })
        .build()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn etat_du_kotlin() {
        let s: SetupStatus = serde_json::from_str(r#"{"sdk":33,"homeRole":true,"home":false,"installApps":true}"#).unwrap();
        assert!(s.home_role && !s.home && s.install_apps);
        assert_eq!(s.sdk, 33);
    }
}
