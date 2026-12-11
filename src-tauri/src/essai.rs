//! Version d'essai Android sur PC (`--features essai`, docs/ANDROID.md §20). Jamais publiée.
//!
//! Sur Android, une partie se termine quand iBox revient au premier plan (`on_resumed` du lanceur
//! et des applications Android). Sur PC aucun émulateur ne s'ouvre : le panneau de simulation, ou
//! « Revenir à iBox » sur l'écran du bas, termine la partie à la place du joueur.

use tauri::AppHandle;

/// Fin de la partie simulée, comme le retour dans iBox sur la console.
#[tauri::command]
pub fn essai_game_end(app: AppHandle) {
    crate::launcher::android::on_resumed(&app);
    crate::android_apps::on_resumed(&app);
}
