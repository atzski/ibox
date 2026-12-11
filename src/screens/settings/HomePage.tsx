import { useState } from "react";
import { useSettings } from "@/services/settings";
import { CollectionBackgroundPicker } from "@/components/home/CollectionBackgroundPicker";
import { useNav } from "@/app/navigation";
import { Button, Segmented } from "@/components/ui/Button";
import { CUSTOMIZE_HOME } from "@/app/homeTab";
import { capabilities } from "@/services/capabilities";
import { useSecondPrefs } from "@/services/secondScreen";
import { HomeScreenRow } from "./SecondScreenPage";
import { Group, Row } from "./ui";

// ——— Affichage › Écran d'accueil ———

export function HomePage() {
  const s = useSettings();
  const go = useNav((n) => n.go);
  const [picking, setPicking] = useState(false);
  const bg = s.collectionBackground;
  const second = useSecondPrefs();
  return (
    <Group title="Vos cases" icon="grid" note="Les stickers animés demandent une clé gratuite : Vous › Services connectés.">
      <Row label="Déplacer, agrandir, ajouter ou retirer les cases de l'accueil">
        <Button variant="primary" icon="edit" onClick={() => { go({ name: "home" }); requestAnimationFrame(() => window.dispatchEvent(new Event(CUSTOMIZE_HOME))); }}>
          Personnaliser
        </Button>
      </Row>
      <Row label="Case Ma collection">
        <Segmented<"vitrine" | "shelves">
          label="Case Ma collection"
          value={s.collectionStyle ?? "vitrine"}
          onChange={(v) => s.set("collectionStyle", v)}
          options={[
            { value: "vitrine", label: "Vitrine 3D" },
            { value: "shelves", label: "Étagères" },
          ]}
        />
      </Row>
      {s.collectionStyle === "shelves" && (
        <Row label="Image de Ma collection" note={!bg || bg.type === "random" ? "Un de vos jeux au hasard, à chaque retour sur l'accueil" : "Image choisie"}>
          <Button icon="image" onClick={() => setPicking(true)}>Choisir</Button>
        </Row>
      )}
      {/* deux écrans (AYN Thor) : sur quel écran vit l'accueil, aussi ici où on le cherche */}
      {capabilities().secondScreen && second.enabled && second.menu === "nav" && <HomeScreenRow />}
      {picking && <CollectionBackgroundPicker onClose={() => setPicking(false)} />}
    </Group>
  );
}
