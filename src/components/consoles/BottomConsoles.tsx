import { useMemo, useState } from "react";
import { useReducedMotion } from "motion/react";
import type { SecondCommand, SecondSplit } from "@/components/second/model";
import { CONSOLE_GRID_COLS } from "@/app/consoleNav";
import { ConsoleColumns } from "./ConsoleColumns";

/**
 * Écran du bas, onglet Consoles (deux écrans, docs/ANDROID.md §46, §55) : les marques et la grille des
 * consoles dessinées d'après l'état envoyé par le haut. Toucher une marque la choisit (ses consoles apparaissent),
 * toucher une console la montre en haut, la toucher encore ouvre ses jeux. iBox Platforms : un
 * toucher la montre, un second l'ouvre.
 */
export function BottomConsoles({ split, send }: { split: SecondSplit; send: (cmd: SecondCommand) => void }) {
  const reduced = useReducedMotion() ?? false;
  const brands = split.brands ?? [];
  const brand = Math.max(0, Math.min(brands.length - 1, split.brand ?? 0));
  const name = brands[brand]?.name;
  const column = split.column ?? "brands";
  const items = useMemo(() => split.entries.filter((e) => e.brand && e.brand === name), [split.entries, name]);
  // l'icône de la console arrive dans `consoleIcon` (`icon` sert déjà aux pictogrammes du menu)
  const tiles = useMemo(() => items.map((e) => ({ key: e.key, label: e.label, short: e.short, sub: e.sub ?? "", count: e.count, color: e.color ?? "#FF6A5C", icon: e.consoleIcon, empty: e.count === 0 })), [items]);
  const shownKey = split.entries[split.sel]?.key;
  const pick = Math.max(0, items.findIndex((e) => e.key === shownKey));
  const platformsIndex = split.entries.findIndex((e) => e.key === "platforms");
  // crayon du panneau (§46.8) : le choix se fait ici, le réglage est gardé en haut
  const [editing, setEditing] = useState(false);

  return (
    <ConsoleColumns
      brands={brands}
      brand={brand}
      column={column}
      items={tiles}
      pick={pick}
      away={split.focus === "shelf"}
      reduced={reduced}
      cols={CONSOLE_GRID_COLS}
      look={split.look ?? "auto"}
      editing={editing}
      onEdit={() => setEditing(!editing)}
      onLook={(look) => send({ type: "split", action: "look", look })}
      onBrand={(i) => {
        // iBox Platforms déjà montrée en haut : le second toucher l'ouvre
        if (brands[i]?.direct && i === brand && platformsIndex >= 0) send({ type: "split", action: "activate", index: platformsIndex });
        else send({ type: "split", action: "brand", index: i });
      }}
      onItem={(i) => {
        const index = split.entries.indexOf(items[i]);
        if (index < 0) return;
        const shownHere = i === pick && column === "consoles" && split.focus !== "shelf";
        send({ type: "split", action: shownHere ? "activate" : "select", index });
      }}
    />
  );
}
