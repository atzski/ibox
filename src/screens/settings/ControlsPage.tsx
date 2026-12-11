import { useState } from "react";
import { ControlsSheet } from "@/components/shell/QuickMenu";
import { useSettings } from "@/services/settings";
import { Segmented } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { padLabels, useGamepad, type ConfirmSide, type PadFamily } from "@/input/gamepad";
import { useInteractionMode, type InteractionPreference } from "@/services/interactionMode";
import { Button } from "@/components/ui/Button";
import { PressAPrompt, usePressA } from "@/components/shell/PressA";
import { confirmButton } from "@/input/gamepad";
import { Group, Row } from "./ui";

/** Ancien réglage par position (« Bas », « Droite ») lu comme « A valide » ou « B valide ». */
export function confirmChoice(side: ConfirmSide, family: PadFamily): "auto" | "swap" {
  if (side === "auto" || side === "swap") return side;
  return side === confirmButton(family, "auto") ? "auto" : "swap";
}

/** « Appuyez sur A » à la demande : iBox se trompe de bouton sur cette console. */
function PressARow() {
  const [on, setOn] = useState(false);
  const { done, again, restart } = usePressA(on);
  return (
    <Row label="Reconnaître le bouton A" note={on ? undefined : "Si A et B sont inversés"}>
      {on && !done ? (
        <PressAPrompt done={false} again={again} />
      ) : (
        <Button variant="soft" onClick={() => { restart(); setOn(true); }}>
          {done ? "Recommencer" : "Commencer"}
        </Button>
      )}
    </Row>
  );
}

// ——— Manette ———

export function ControlsPage() {
  const s = useSettings();
  const pad = useGamepad();
  const labels = padLabels(pad.family, s.gamepadConfirm);
  const familyName: Record<PadFamily, string> = {
    xbox: "manette type Xbox",
    playstation: "manette type PlayStation",
    nintendo: "manette type Nintendo",
    deck: "commandes du Steam Deck",
    handheld: "commandes de la console",
    generic: "manette standard",
  };
  return (
    <>
      <div
        className={`mb-5 flex items-center gap-5 rounded-[1.6rem] p-6 ring-1 ring-white/70 ${pad.connected ? "bg-gradient-to-r from-[#DDF6EA] to-white/80" : "bg-white/70"}`}
      >
        <span className={`grid size-16 place-items-center rounded-[1.2rem] ${pad.connected ? "bg-mint text-ink" : "bg-cream-deep text-ink-soft"}`}>
          <Icon name="gamepad" size="2em" />
        </span>
        <div className="min-w-0">
          <div className="text-[1.15rem] font-bold text-ink">{pad.connected ? "Manette connectée" : "Aucune manette détectée"}</div>
          <div className="text-[0.88rem] font-semibold text-ink-soft">
            {pad.connected ? `${familyName[pad.family]} — ${shortPadName(pad.name)}` : "Branchez une manette puis appuyez sur un bouton"}
          </div>
        </div>
        <span className={`ml-auto rounded-full px-4 py-1.5 text-[0.8rem] font-extrabold ${pad.connected ? "bg-white text-ink" : "bg-cream-deep text-ink-soft"}`}>
          {pad.connected ? "Prête" : "En attente"}
        </span>
      </div>
      <InteractionGroup />
      <Group title="Boutons" icon="motion">
        <Row label="Bouton de validation" note={`Valider : ${labels.confirm} · Retour : ${labels.back}`}>
          <Segmented<"auto" | "swap">
            label="Bouton de validation"
            value={confirmChoice(s.gamepadConfirm, pad.family)}
            onChange={(v) => s.set("gamepadConfirm", v)}
            options={[
              { value: "auto", label: "A valide" },
              { value: "swap", label: "B valide" },
            ]}
          />
        </Row>
        <PressARow />
      </Group>
      <Group title="Commandes" icon="grid" note="Les mêmes partout dans iBox. Valider un champ de texte à la manette ouvre le clavier virtuel ; dans la fiche d'un jeu, les gâchettes zooment sur le boîtier.">
        <div className="border-none py-1">
          <ControlsSheet family={pad.connected ? pad.family : "xbox"} side={s.gamepadConfirm} />
        </div>
      </Group>
    </>
  );
}

/**
 * Utilisation (services/interactionMode.ts) : Bureau (souris, fenêtre) ou Console (manette,
 * télévision : interface agrandie, curseur masqué quand il ne bouge plus). Automatique choisit
 * Console sur une console portable reconnue.
 */
function InteractionGroup() {
  const pref = useSettings((s) => s.interactionMode ?? "auto");
  const set = useSettings((s) => s.set);
  const mode = useInteractionMode();
  const note = pref === "console" ? "Interface agrandie pour la manette et la télévision, curseur masqué quand il ne bouge plus" : pref === "desktop" ? undefined : mode === "console" ? "Console sur cet appareil" : "Bureau sur cet appareil";
  return (
    <Group title="Utilisation" icon="gamepad">
      <Row label="Mode d'interaction" note={note}>
        <Segmented<InteractionPreference>
          label="Mode d'interaction"
          value={pref}
          onChange={(v) => set("interactionMode", v)}
          options={[
            { value: "auto", label: "Automatique" },
            { value: "desktop", label: "Bureau" },
            { value: "console", label: "Console" },
          ]}
        />
      </Row>
    </Group>
  );
}

/** Nom lisible : l'identifiant brut contient souvent les codes fabricant. */
function shortPadName(id: string): string {
  return id.replace(/\(.*\)/g, "").trim() || id;
}
