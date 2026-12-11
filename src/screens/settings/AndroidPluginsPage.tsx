import { useState } from "react";
import { Logo } from "@/components/music/Logo";
import { Button } from "@/components/ui/Button";
import { enableAndroidMusic, openAndroidMusic, showYouTubeMusic } from "@/services/musicAndroid";
import { PLUGINS_CHANGED, useNowPlaying } from "@/services/nowPlaying";
import { useSettings } from "@/services/settings";
import { sound } from "@/services/sound";
import { Group, Row, Toggle } from "./ui";

/**
 * Paramètres › Plugins sur Android (docs/ANDROID.md §38) : pas de catalogue ni d'installation
 * (plugins à fenêtre, PC seulement). Music in the Box y est intégré à iBox : on le montre comme
 * sur PC, avec sa marche, son état, son ouverture et son compte. iClips n'a pas d'équivalent
 * (captures du système, §32), comme un PC sans clips.
 */
export function AndroidPluginsPage() {
  const on = useSettings((s) => s.musicAndroidOff !== true);
  const set = useSettings((s) => s.set);
  const now = useNowPlaying((s) => (s.enabled ? s.state?.now ?? null : null));
  const [error, setError] = useState<string | null>(null);

  const toggle = async (v: boolean) => {
    set("musicAndroidOff", !v);
    sound.play(v ? "on" : "off");
    setError(null);
    // éteint : la page YouTube Music se ferme ; la case de l'accueil et la pastille suivent
    await enableAndroidMusic();
    window.dispatchEvent(new Event(PLUGINS_CHANGED));
  };

  const openYtm = () =>
    void showYouTubeMusic(true).catch(() => setError("YouTube Music ne répond pas. Réessayez dans un instant."));

  return (
    <>
      <Group title="Installés" icon="check" note="Music in the Box fait partie d'iBox sur cet appareil : rien à installer ni à mettre à jour à part.">
        <div className="flex flex-col gap-3 py-4">
          <div className="flex items-start gap-4">
            <span className="grid size-14 shrink-0 place-items-center">
              <Logo size={56} playing={!!now?.playing} still />
            </span>
            <div className="min-w-0 flex-1">
              <span data-no-i18n className="text-[1.05rem] font-bold text-ink">Music in the Box</span>
              <p role="status" className="mt-2 text-[0.86rem] font-bold text-ink">
                {!on ? (
                  "Éteint"
                ) : now ? (
                  <>
                    <span>{now.playing ? "En cours :" : "En pause :"}</span>{" "}
                    <span data-no-i18n>{now.artist ? `${now.title} · ${now.artist}` : now.title}</span>
                  </>
                ) : (
                  "Allumé, rien ne joue"
                )}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 pl-[4.5rem]">
            <Toggle label="Activer Music in the Box" checked={on} onChange={(v) => void toggle(v)} />
            {on && (
              <Button variant="primary" icon="play" onClick={() => openAndroidMusic()}>
                Ouvrir Music in the Box
              </Button>
            )}
          </div>
        </div>
      </Group>
      {on && (
        <Group title="YouTube Music" icon="user">
          <Row label="Compte" note="Connectez-vous une fois dans YouTube Music : iBox garde la session sur cet appareil. B ou Retour revient à iBox.">
            <Button icon="play" onClick={openYtm}>
              Ouvrir YouTube Music
            </Button>
          </Row>
          {error && <p role="alert" className="pb-3 text-[0.88rem] font-semibold text-ink-soft">{error}</p>}
        </Group>
      )}
    </>
  );
}
