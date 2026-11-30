import { SPRING } from "@/motion/tokens";
import { InetboxPanel } from "@/components/social/InetboxPanel";
import { useEffect, useRef, useState } from "react";
import { input } from "@/input/InputController";
import { useBack } from "@/input/useInput";
import { motion } from "motion/react";
import { ConsolesPanel } from "@/components/extras/ConsolesPanel";
import { usePlatform } from "@/services/platform";
import { AndroidConsolesPanel } from "@/components/android/AndroidConsolesPanel";
import { useSettings } from "@/services/settings";
import { useReducedMotion, useScreenChrome } from "@/app/shellState";
import { Icon } from "@/components/ui/Icon";
import { sound } from "@/services/sound";
import { ManualSettings } from "@/components/manual/ManualSettings";
import { EmulatorsPanel } from "@/components/library/EmulatorsPanel";
import { PcSettingsPanel } from "@/components/pc/PcSettingsPanel";
import { Avatar } from "@/components/profile/Avatar";
import { SmartConfigSettings } from "@/components/smartconfig/SmartConfigSettings";
import { ControlsPage } from "./settings/ControlsPage";
import { DisplayPage } from "./settings/DisplayPage";
import { SecondScreenPage } from "./settings/SecondScreenPage";
import { HomePage } from "./settings/HomePage";
import { ImagesPage, LibraryPage } from "./settings/LibraryPage";
import { PluginsPage } from "./settings/PluginsPage";
import { ProfilePage } from "./settings/ProfilePage";
import { RemotePlayPage } from "./settings/RemotePlayPage";
import { SoundPage } from "./settings/SoundPage";
import { DownloadPopupsToggle, FriendAlertsToggle, SystemPage } from "./settings/SystemPage";
import { Group, Row, Toggle } from "./settings/ui";
import { isSettingsCategory, visibleSettingsCategories, type SettingsCategory, type SettingsCategoryId } from "./settings/categories";
import { capabilities } from "@/services/capabilities";

type CategoryId = SettingsCategoryId;
type Category = SettingsCategory;

// catégorie gardée entre deux visites
let lastCategory: CategoryId = "profile";

/**
 * Paramètres, à la manière d'une console : un rail de catégories à gauche
 * (pastille qui glisse vers la sélection), une page illustrée à droite.
 * Tout est enregistré automatiquement.
 */
export function SettingsScreen({ category }: { category?: string } = {}) {
  // catégories présentes sur l'appareil (Android : ni PC, ni SmartConfig, ni Remote Play, ni plugins ;
  // la plateforme est lue avant le premier rendu et ne change plus)
  const [CATEGORIES] = useState(() => visibleSettingsCategories(capabilities()));
  const isCategory = (id: unknown): id is CategoryId => isSettingsCategory(id) && CATEGORIES.some((c) => c.id === id);
  const [cat, setCat] = useState<CategoryId>(() => {
    if (isCategory(category)) lastCategory = category;
    return isCategory(lastCategory) ? lastCategory : "profile";
  });
  // une notification peut ouvrir une catégorie précise alors que les Paramètres sont déjà affichés
  useEffect(() => {
    const onCategory = (e: Event) => {
      const id = (e as CustomEvent<string | undefined>).detail;
      if (isCategory(id)) { lastCategory = id; setCat(id); }
    };
    window.addEventListener("ibox:settings-category", onCategory);
    return () => window.removeEventListener("ibox:settings-category", onCategory);
  }, []);
  const current = CATEGORIES.find((c) => c.id === cat)!;
  const reduced = useReducedMotion();
  const name = useSettings((s) => s.profileName.trim() || "Joueur");
  const avatar = useSettings((s) => s.profileAvatar);

  useScreenChrome({
    title: "Paramètres",
    hints: [
      { keys: ["↑", "↓", "←", "→"], label: "Naviguer" },
      { keys: ["Q", "E"], label: "Catégorie" },
      { keys: ["Pg↑", "Pg↓"], label: "Défiler vite" },
      { keys: ["Échap"], label: "Retour" },
    ],
  });

  const choose = (id: CategoryId) => {
    if (id === cat) return;
    sound.play("tab");
    lastCategory = id;
    setCat(id);
  };

  // Q / E (LB / RB) : catégorie précédente / suivante, sans quitter l'endroit où l'on est
  const pageRef = useRef<HTMLElement>(null);
  // une nouvelle catégorie s'ouvre en haut de sa page (pas au défilement de la précédente)
  // (pas au montage : la page est déjà en haut, et la lire forçait une mise en page complète)
  const shownCat = useRef(cat);
  // la première page arrive avec l'écran (son glissement s'ajoutait à celui de l'écran) ;
  // seules les catégories choisies ensuite glissent en place
  const firstPage = useRef(true);
  useEffect(() => void (firstPage.current = false), []);
  useEffect(() => {
    if (shownCat.current === cat) return;
    shownCat.current = cat;
    const el = pageRef.current;
    if (el && el.scrollTop > 0) el.scrollTop = 0;
  }, [cat]);
  useEffect(
    () =>
      input.onTab((d) => {
        const i = CATEGORIES.findIndex((c) => c.id === cat);
        const next = CATEGORIES[(i + d + CATEGORIES.length) % CATEGORIES.length];
        const inPage = !!pageRef.current?.contains(document.activeElement);
        choose(next.id);
        requestAnimationFrame(() => requestAnimationFrame(() => {
          const target = inPage
            ? input.focusables().find((el) => pageRef.current?.contains(el))
            : document.querySelector<HTMLElement>(`[data-category="${next.id}"]`);
          if (target) input.focus(target, { instant: true });
        }));
        return "quiet";
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cat],
  );
  // Retour depuis une page : on revient d'abord à la liste des catégories
  useBack(() => {
    if (!pageRef.current?.contains(document.activeElement)) return false;
    const target = document.querySelector<HTMLElement>(`[data-category="${cat}"]`);
    if (!target) return false;
    input.focus(target);
    return true;
  });

  const groups = [...new Set(CATEGORIES.map((c) => c.group))];

  return (
    // ibox-settings : rail et en-tête resserrés sur les petits écrans Android (styles/android.css)
    // contenu borné et centré avec son rail sur un écran large : des lignes de réglage lisibles
    <div className="ibox-settings grid h-full grid-cols-[17.5rem_minmax(0,92rem)] justify-center gap-7 px-[3rem] pb-6">
      <nav
        className="flex min-h-0 flex-col overflow-y-auto rounded-[1.8rem] bg-white p-3 shadow-[0_6px_0_light-dark(color-mix(in_srgb,var(--key-line)_8%,transparent),rgba(0,0,0,0.3))]"
        data-nav-group="settings-nav"
        // droite : on entre dans la page affichée ; en bas de la liste, on y reste
        data-nav-right={`[data-nav-group="settings-${cat}"] [data-focusable]`}
        data-nav-contain="down"
        aria-label="Catégories des paramètres"
      >
        <div className="mb-2 flex items-center gap-3 rounded-2xl px-2 py-2">
          <Avatar size={44} name={name} choice={avatar} />
          <div className="min-w-0">
            <div className="font-display text-[1.2rem] font-semibold text-ink">Paramètres</div>
            <div className="truncate text-[0.85rem] font-bold text-ink-soft">{name}</div>
          </div>
        </div>
        {groups.map((g) => (
          <div key={g} className="mt-2">
            <div className="px-3 pt-1 pb-1 text-[0.8rem] font-bold text-ink-soft">{g}</div>
            {CATEGORIES.filter((c) => c.group === g).map((c) => {
              const active = c.id === cat;
              return (
                <button
                  key={c.id}
                  data-focusable
                  data-autofocus={active || undefined}
                  data-category={c.id}
                  aria-current={active ? "page" : undefined}
                  onClick={() => choose(c.id)}
                  onFocus={() => document.documentElement.dataset.input !== "pointer" && choose(c.id)}
                  className="ibox-focusable relative flex w-full items-center gap-3 rounded-full px-1.5 py-1.5 text-left [--ring-radius:999px]"
                >
                  {active && (
                    <motion.span
                      layoutId={reduced ? undefined : "settings-pill"}
                      className="absolute inset-0 rounded-full bg-[var(--accent-soft)]"
                      transition={SPRING.snappy}
                    />
                  )}
                  {/* une seule couleur : la catégorie ouverte devient un bonbon fraise cerclé de prune */}
                  <span
                    className={`relative grid size-9 shrink-0 place-items-center rounded-full transition-[transform,background-color] duration-300 ease-[var(--ease-spring)] ${active ? "scale-110 bg-[var(--accent-key)] text-[var(--accent-key-on)] shadow-[inset_0_0_0_var(--key-stroke)_var(--key-line),0_3px_0_var(--key-line)] [--icon-facet:#ffffff99]" : "bg-cream-deep text-ink"}`}
                  >
                    <Icon name={c.icon} size="1.15em" />
                  </span>
                  <span className={`relative text-[0.98rem] font-bold transition-colors duration-200 ${active ? "text-ink" : "text-ink-soft"}`}>{c.label}</span>
                </button>
              );
            })}
          </div>
        ))}
      </nav>

      {/* en haut et en bas d'une page le focus reste dans la page (il partait dans la liste et
          changeait de catégorie) ; gauche revient à la catégorie affichée */}
      <section
        ref={pageRef}
        // `overflow-x-hidden` : la page qui glisse en place (24 px) dépassait à droite et faisait
        // apparaître une barre de défilement horizontale en bas, le temps du glissement
        className="min-h-0 overflow-x-hidden overflow-y-auto pr-1 pb-8"
        data-nav-group={`settings-${cat}`}
        data-nav-contain="up down"
        data-nav-left={`[data-category="${cat}"]`}
      >
        {/* la page précédente disparaît aussitôt : la manette ne vise jamais un élément sortant */}
        <motion.div
          key={cat}
          initial={firstPage.current ? false : { opacity: 0, x: reduced ? 0 : 24 }}
          animate={{ opacity: 1, x: 0 }}
          // le mouvement est un ressort, l'opacité une courbe brève : la page est lisible tout de suite
          transition={{ ...SPRING.smooth, opacity: { duration: 0.22, ease: [0.22, 1, 0.36, 1] } }}
        >
          <PageHeader category={current} reduced={reduced} />
          <CategoryPage id={cat} />
        </motion.div>
      </section>
    </div>
  );
}

/** En-tête de la page : l'icône de la catégorie dans un bonbon blanc, le titre et une phrase. Pas de bandeau. */
function PageHeader({ category, reduced }: { category: Category; reduced: boolean }) {
  return (
    <div className="ibox-settings-head relative mb-4 flex items-center gap-4 px-2 pt-1">
      {/* l'icône de la catégorie se pose avec un petit rebond à chaque page */}
      <motion.span
        initial={reduced ? false : { scale: 0.7, rotate: -8 }}
        animate={{ scale: 1, rotate: 0 }}
        transition={SPRING.pop}
        className="grid size-16 shrink-0 place-items-center rounded-full bg-white text-ink shadow-[inset_0_0_0_var(--key-stroke)_var(--key-line-soft),0_4px_0_var(--key-line)]"
      >
        <Icon name={category.icon} size="1.7em" />
      </motion.span>
      <div className="min-w-0">
        <h1 className="font-display text-[2rem] leading-tight font-semibold text-ink">{category.label}</h1>
        <p className="mt-0.5 text-[0.95rem] font-semibold text-ink-soft">{category.id === "remoteplay" && !capabilities().remotePlayHost ? "Rejoindre la partie d'un ami sur un PC iBox" : category.hint}</p>
      </div>
    </div>
  );
}

function CategoryPage({ id }: { id: CategoryId }) {
  switch (id) {
    case "inetbox":
      return (
        <>
          <Group><InetboxPanel /></Group>
          <Group title="Activité des amis" icon="user">
            <Row label="Notifications d'activité" note="Quand un ami se connecte ou lance un jeu (les invitations à jouer sont toujours annoncées)">
              <FriendAlertsToggle />
              <DownloadPopupsToggle />
            </Row>
          </Group>
        </>
      );
    case "profile":
      return <ProfilePage />;
    case "home":
      return <HomePage />;
    case "display":
      return <DisplayPage />;
    case "library":
      return <LibraryPage />;
    case "consoles":
      return (
        <Group title="Réglages par console" icon="gamepad" note="Chaque console : son émulateur, le plein écran, les paramètres de lancement et où vont les sauvegardes.">
          <div className="border-none">
            {/* Android : émulateurs Android (table d'ES-DE), docs/ANDROID.md §17 */}
            {usePlatform.getState().android ? <AndroidConsolesPanel /> : <ConsolesPanel />}
          </div>
        </Group>
      );
    case "pc":
      return (
        <>
          <Group title="Boutiques PC" icon="gamepad">
            <PcSettingsPanel />
          </Group>
          <Group title="Émulateurs" icon="disc">
            <EmulatorsPanel />
          </Group>
        </>
      );
    case "smartconfig":
      return <SmartConfigSettings ui={{ Group, Row, Toggle }} />;
    case "images":
      return <ImagesPage />;
    case "manuals":
      return <ManualSettings ui={{ Group, Row, Toggle }} />;
    case "sound":
      return <SoundPage />;
    case "controls":
      return <ControlsPage />;
    case "remoteplay":
      return <RemotePlayPage />;
    case "plugins":
      return <PluginsPage />;
    case "system":
      return <SystemPage />;
    case "secondscreen":
      return <SecondScreenPage />;
  }
}
