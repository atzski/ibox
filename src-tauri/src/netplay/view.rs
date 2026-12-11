//! Vue du salon pour l'interface (`LobbyView`) : tout est décidé ici, l'interface n'affiche que ça.

use super::types::{Engine, LobbyState, LobbyView, LocalRole, Member, Phase, Problem, Role, Route, Status, Step, ViewGame, ViewMember};

/// Ce que seul cet iBox sait.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Local {
    pub me: String,
    /// Jeu de la bibliothèque locale (hôte : le sien ; invité : celui trouvé).
    pub game_id: Option<i64>,
    pub route: Option<Route>,
    pub steps: Vec<Step>,
    pub error: Option<Problem>,
    /// Invité : cœur de l'hôte en cours d'installation (nom lisible).
    pub installing: Option<String>,
    /// Invité : installation du cœur de l'hôte déjà tentée dans ce salon (une seule fois).
    pub core_tried: bool,
    /// Azahar, Eden : port local à taper dans « Connexion directe » (adresse 127.0.0.1).
    pub join_port: Option<u16>,
}

fn problems_of(m: &Member) -> Vec<Problem> {
    let mut p = m.manifest.as_ref().map(|x| x.problems.clone()).unwrap_or_default();
    if let Some(code) = m.problem {
        if !p.iter().any(|x| x.code == code) {
            p.push(Problem::new(code));
        }
    }
    p
}

fn status_of(m: &Member, problems: &[Problem]) -> Status {
    match &m.manifest {
        None => Status::Blocked,
        Some(_) => super::types::status_of(problems),
    }
}

/// Émulateur du salon : celui du manifeste de l'hôte (RetroArch tant qu'il n'est pas connu).
pub fn engine_of(state: &LobbyState) -> Engine {
    state.members.iter().find(|m| m.account_id == state.host_id).and_then(|m| m.manifest.as_ref()).map(|m| m.engine).unwrap_or_default()
}

/// Salon Dolphin en réseau local : choisi par l'hôte, porté par son manifeste.
pub fn lan_of(state: &LobbyState) -> bool {
    state.members.iter().find(|m| m.account_id == state.host_id).and_then(|m| m.manifest.as_ref()).is_some_and(|m| m.engine == Engine::Dolphin && m.lan)
}

pub fn build(state: &LobbyState, local: &Local) -> LobbyView {
    let mut present: Vec<&Member> = state.members.iter().filter(|m| m.phase != Phase::Left).collect();
    // hôte d'abord, puis ordre d'arrivée
    present.sort_by_key(|m| (m.account_id != state.host_id, m.joined_at));
    let mut next_slot = 1u8;
    let members = present
        .into_iter()
        .map(|m| {
            let slot = if m.role == Role::Play {
                let s = next_slot;
                next_slot = next_slot.saturating_add(1);
                s
            } else {
                0
            };
            let problems = problems_of(m);
            ViewMember {
                account_id: m.account_id.clone(),
                name: m.name.clone(),
                slot,
                is_host: m.account_id == state.host_id,
                is_me: m.account_id == local.me,
                role: m.role,
                phase: m.phase,
                status: status_of(m, &problems),
                problems,
                connected: m.connected,
            }
        })
        .collect::<Vec<_>>();
    let my_role = state.members.iter().find(|m| m.account_id == local.me).map(|m| m.role).unwrap_or(Role::Play);
    LobbyView {
        lobby_id: state.id.clone(),
        engine: engine_of(state),
        lan: lan_of(state),
        role: if state.host_id == local.me { LocalRole::Host } else { LocalRole::Guest },
        state: state.state,
        game: ViewGame { platform_id: state.game.platform_id.clone(), title: state.game.title.clone(), game_id: local.game_id },
        visibility: state.visibility,
        name: state.name.clone(),
        max_players: state.max_players,
        capacity: if state.capacity == 0 { state.max_players } else { state.capacity },
        my_role,
        members,
        route: local.route.clone(),
        steps: local.steps.clone(),
        error: local.error.clone(),
        installing: local.installing.clone(),
        join_port: local.join_port,
        chat: state.chat.clone(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::netplay::types::*;

    fn lobby() -> LobbyState {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../docs/online-multiplayer/fixtures/lobby-state.json");
        serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
    }

    #[test]
    fn places_statuts_et_role() {
        let state = lobby();
        let local = Local { me: "3f2e1d0c-9b8a-4766-a554-433221100fed".into(), game_id: Some(42), ..Default::default() };
        let v = build(&state, &local);
        assert_eq!(v.role, LocalRole::Guest);
        assert_eq!(v.members[0].slot, 1);
        assert!(v.members[0].is_host);
        assert_eq!(v.members[1].slot, 2);
        assert!(v.members[1].is_me);
        // problème de partie publié par le membre : ajouté à ses problèmes, statut bloqué
        assert_eq!(v.members[1].problems, vec![Problem::new(Code::HostUnreachable)]);
        assert_eq!(v.members[1].status, Status::Blocked);
        assert_eq!(v.game.game_id, Some(42));
    }

    #[test]
    fn spectateurs_sans_place_et_partis_retires() {
        let mut state = lobby();
        state.members[1].role = Role::Watch;
        let mut gone = state.members[1].clone();
        gone.account_id = "11111111-1111-4111-8111-111111111111".into();
        gone.phase = Phase::Left;
        state.members.push(gone);
        let v = build(&state, &Local { me: state.host_id.clone(), ..Default::default() });
        assert_eq!(v.role, LocalRole::Host);
        assert_eq!(v.members.len(), 2);
        assert_eq!(v.members[1].slot, 0);
    }
}
