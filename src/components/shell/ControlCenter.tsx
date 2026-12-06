import { useState } from "react";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { Icon, type IconName } from "@/components/ui/Icon";
import { HomeBackgroundPicker } from "@/components/home/HomeBackgroundPicker";
import { requestDraw } from "@/app/draw";
import { useLibrary } from "@/services/library";
import { Avatar } from "@/components/profile/Avatar";
import { ProfileModal } from "@/components/profile/ProfileModal";
import { Toggle, VolumeControl } from "@/screens/settings/ui";
import { useCommands } from "@/input/commands";
import { useNav, useRoute } from "@/app/navigation";
import { useSettings } from "@/services/settings";
import { listProfiles, switchProfile, useSession } from "@/services/profiles";
import { sound } from "@/services/sound";
import { usePowerOff } from "./PowerButton";

/**
 * Centre de contrôle : ouvert par l'avatar de la barre du haut ou la touche Menu (≡) de la
 * manette, en mode Console comme en mode Bureau. Le profil, changer de joueur, les raccourcis
 * (Succès, Communauté, Au hasard, Fond, Recherche), le son, les Paramètres, le menu rapide et
 * l'extinction, en un seul endroit.
 * Toujours monté (App) : la confirmation d'extinction et la fiche de profil lui survivent.
 */
export function ControlCenterHost() {
  const open = useCommands((c) => c.control);
  const setControl = useCommands((c) => c.setControl);
  const [editing, setEditing] = useState(false);
  const [picking, setPicking] = useState(false);
  const power = usePowerOff();
  return (
    <>
      {open && (
        <ControlCenter
          onClose={() => setControl(false)}
          onEditProfile={() => {
            setControl(false);
            sound.play("profile");
            setEditing(true);
          }}
          onBackground={() => {
            setControl(false);
            sound.play("open");
            setPicking(true);
          }}
          onPower={
            power.available
              ? () => {
                  setControl(false);
                  power.request();
                }
              : undefined
          }
        />
      )}
      {editing && <ProfileModal onClose={() => setEditing(false)} />}
      {picking && <HomeBackgroundPicker onClose={() => setPicking(false)} />}
      {power.node}
    </>
  );
}

function ControlCenter({ onClose, onEditProfile, onBackground, onPower }: { onClose: () => void; onEditProfile: () => void; onBackground: () => void; onPower?: () => void }) {
  const s = useSettings();
  const games = useLibrary((l) => l.games.length);
  const shortcuts: { icon: IconName; label: string; run: () => void }[] = [
    { icon: "trophy", label: "Succès", run: () => { sound.play("enter"); onClose(); useNav.getState().go({ name: "achievements" }); } },
    { icon: "globe", label: "iBox Community", run: () => { sound.play("enter"); onClose(); useNav.getState().go({ name: "community" }); } },
    // le tirage joue ses propres sons en arrivant sur l'étagère
    ...(games > 1 ? [{ icon: "dice" as const, label: "Au hasard", run: () => { onClose(); requestDraw(); } }] : []),
    { icon: "image", label: "Fond de l’accueil", run: onBackground },
    { icon: "search", label: "Recherche", run: () => { sound.play("search"); useCommands.getState().setSearch(true); } },
  ];
  const profile = s.profileName.trim() || "Joueur";
  const route = useRoute();
  const [busy, setBusy] = useState(false);
  const others = listProfiles().filter((p) => p.id !== s.activeProfileId);

  const pick = async (id: string) => {
    setBusy(true);
    sound.play("select");
    try {
      await switchProfile(id);
    } finally {
      setBusy(false);
      onClose();
    }
  };

  return (
    <Modal title={profile} width="42rem" onClose={onClose}>
      <div className="flex flex-col gap-5">
        <div data-nav-group="cc-profile" className="flex items-center gap-4">
          <Avatar size={72} />
          <Button icon="edit" autoFocusScreen cue={null} onClick={onEditProfile}>
            Modifier le profil
          </Button>
        </div>

        <section aria-label="Changer de joueur">
          <h3 className="mb-2 font-display text-[1.05rem] font-semibold text-ink">Changer de joueur</h3>
          <div data-nav-group="cc-players" className="flex flex-wrap gap-3">
            {others.map((p) => (
              <button
                key={p.id}
                data-focusable
                disabled={busy}
                onClick={() => void pick(p.id)}
                className="ibox-focusable ibox-key flex h-14 items-center gap-3 pr-5 pl-2 disabled:opacity-50"
              >
                <Avatar size={40} choice={p.avatar} name={p.name} />
                <span data-no-i18n className="max-w-[10rem] truncate font-bold text-ink">
                  {p.name}
                </span>
              </button>
            ))}
            <button
              data-focusable
              onClick={() => {
                sound.play("open");
                onClose();
                useSession.getState().reset();
              }}
              className="ibox-focusable ibox-key flex h-14 items-center gap-3 px-5 font-bold text-ink"
            >
              <Icon name="user" size="1.2em" />
              Gérer les joueurs
            </button>
          </div>
        </section>

        <section aria-label="Raccourcis">
          <h3 className="mb-2 font-display text-[1.05rem] font-semibold text-ink">Raccourcis</h3>
          <div data-nav-group="cc-shortcuts" className="flex flex-wrap gap-3">
            {shortcuts.map((c) => (
              <button key={c.label} data-focusable onClick={c.run} className="ibox-focusable ibox-key flex h-12 items-center gap-2.5 px-4 font-bold text-ink">
                <Icon name={c.icon} size="1.15em" />
                {c.label}
              </button>
            ))}
          </div>
        </section>

        <section aria-label="Son">
          <h3 className="mb-1 font-display text-[1.05rem] font-semibold text-ink">Son</h3>
          <div className="flex flex-col divide-y-2 divide-[var(--ibox-cream)]">
            <div data-nav-group="cc-ambience" className="flex items-center gap-4 py-2.5">
              <Toggle checked={s.ambienceEnabled} onChange={(v) => s.set("ambienceEnabled", v)} label="Ambiance sonore" />
              <span className="flex-1 font-bold text-ink">Ambiance</span>
              <VolumeControl value={s.ambienceVolume} disabled={!s.ambienceEnabled} onChange={(v) => s.set("ambienceVolume", v)} label="l'ambiance" />
            </div>
            <div data-nav-group="cc-effects" className="flex items-center gap-4 py-2.5">
              <Toggle checked={s.soundEnabled} onChange={(v) => s.set("soundEnabled", v)} label="Effets sonores" />
              <span className="flex-1 font-bold text-ink">Effets</span>
              <VolumeControl value={s.soundVolume} disabled={!s.soundEnabled} onChange={(v) => s.set("soundVolume", v)} label="les effets" test />
            </div>
            {/* aussi sans compte iNetbox : il masque les pop-ups et coupe leurs sons */}
            <div data-nav-group="cc-dnd" className="flex items-center gap-4 py-2.5">
              <Toggle checked={!!s.doNotDisturb} onChange={(v) => s.set("doNotDisturb", v)} label="Ne pas déranger" />
              <span className="flex-1 font-bold text-ink">Ne pas déranger</span>
            </div>
          </div>
        </section>

        <div data-nav-group="cc-actions" className="flex flex-wrap gap-3">
          {route.name !== "settings" && (
            <Button
              icon="gear"
              cue={null}
              onClick={() => {
                sound.play("settings");
                onClose();
                useNav.getState().go({ name: "settings" });
              }}
            >
              Paramètres
            </Button>
          )}
          <Button
            icon="grid"
            cue={null}
            onClick={() => {
              sound.play("open");
              useCommands.getState().setMenu(true);
            }}
          >
            Menu rapide
          </Button>
          {onPower && (
            <Button icon="power" cue={null} className="ml-auto" onClick={onPower}>
              Éteindre
            </Button>
          )}
        </div>
      </div>
    </Modal>
  );
}
