import { SPRING } from "@/motion/tokens";
import { useEffect, useRef, useState } from "react";
import { input } from "@/input/InputController";
import { useBack } from "@/input/useInput";
import { motion } from "motion/react";
import { useSettings } from "@/services/settings";
import { useReducedMotion, useScreenChrome } from "@/app/shellState";
import { Icon } from "@/components/ui/Icon";
import { sound } from "@/services/sound";
import { Avatar } from "@/components/profile/Avatar";
import { capabilities } from "@/services/capabilities";
import { CategoryPage } from "./settings/pages";
import { ConsoleStrip } from "./settings/ConsolePage";
import { SettingsHelp } from "./settings/ui";
import {
  resolveSettingsCategory,
  tabOf,
  visibleSettingsCategories,
  visibleSettingsTabs,
  type SettingsCategory,
  type SettingsCategoryId,
  type SettingsTabId,
} from "./settings/categories";

// onglet gardé entre deux visites (on revient à ses tuiles)
let lastTab: SettingsTabId = "you";

/**
 * Paramètres, à la manière d'une console, sur trois niveaux :
 * 1. le rail de gauche : quatre onglets (Vous, Affichage, Jeux, Système) ;
 * 2. à droite, les pages de l'onglet en tuiles ;
 * 3. une tuile ouvre sa page : le rail montre alors les pages voisines, Retour ramène aux tuiles.
 * Q / E (LB / RB) changent d'onglet sur les tuiles, de page sur une page. Tout est enregistré
 * automatiquement. `category` (liens, recherche, notifications) ouvre directement une page.
 */
export function SettingsScreen({ category, tab: askedTab }: { category?: string; tab?: SettingsTabId } = {}) {
  // pages présentes sur l'appareil (Android : ni SmartConfig, ni Remote Play, ni plugins ;
  // la plateforme est lue avant le premier rendu et ne change plus)
  const [PAGES] = useState(() => visibleSettingsCategories(capabilities()));
  // onglet Console : Android seulement
  const [TABS] = useState(() => visibleSettingsTabs(capabilities()));
  const visible = (id: SettingsCategoryId | undefined): id is SettingsCategoryId => !!id && PAGES.some((c) => c.id === id);
  const [page, setPage] = useState<SettingsCategoryId | null>(() => {
    const id = resolveSettingsCategory(category);
    return visible(id) ? id : null;
  });
  const [tab, setTab] = useState<SettingsTabId>(() => (page ? tabOf(page) : askedTab && TABS.some((t) => t.id === askedTab) ? askedTab : lastTab));
  useEffect(() => void (lastTab = tab), [tab]);
  // une notification peut ouvrir une page précise alors que les Paramètres sont déjà affichés
  useEffect(() => {
    const onCategory = (e: Event) => {
      const id = resolveSettingsCategory((e as CustomEvent<string | undefined>).detail);
      if (visible(id)) { setTab(tabOf(id)); setPage(id); }
    };
    window.addEventListener("ibox:settings-category", onCategory);
    return () => window.removeEventListener("ibox:settings-category", onCategory);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const reduced = useReducedMotion();
  const name = useSettings((s) => s.profileName.trim() || "Joueur");
  const avatar = useSettings((s) => s.profileAvatar);
  const pagesOf = (t: SettingsTabId) => PAGES.filter((c) => c.tab === t);
  const current = page ? PAGES.find((c) => c.id === page)! : null;
  const currentTab = TABS.find((t) => t.id === tab) ?? TABS[0];

  useScreenChrome({
    title: "Paramètres",
    hints: page
      ? [
          { keys: ["↑", "↓", "←", "→"], label: "Naviguer" },
          { keys: ["Q", "E"], label: "Page voisine" },
          { keys: ["Échap"], label: "Retour" },
        ]
      : [
          { keys: ["↑", "↓", "←", "→"], label: "Naviguer" },
          { keys: ["Q", "E"], label: "Onglet" },
          { keys: ["Entrée"], label: "Ouvrir" },
          { keys: ["Échap"], label: "Retour" },
        ],
  });

  const mainRef = useRef<HTMLElement>(null);
  // la première vue arrive avec l'écran (son glissement s'ajoutait à celui de l'écran)
  const first = useRef(true);
  useEffect(() => void (first.current = false), []);
  // nouvelle vue : en haut (pas au défilement de la précédente)
  const shown = useRef(`${tab}/${page}`);
  useEffect(() => {
    const key = `${tab}/${page}`;
    if (shown.current === key) return;
    shown.current = key;
    const el = mainRef.current;
    if (el && el.scrollTop > 0) el.scrollTop = 0;
  }, [tab, page]);

  /** Pose le focus après le rendu de la nouvelle vue (deux images : la vue est montée). */
  const focusLater = (selector: string) =>
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const target = document.querySelector<HTMLElement>(selector);
      if (target) input.focus(target, { instant: true });
    }));

  const chooseTab = (id: SettingsTabId) => {
    if (id === tab) return;
    sound.play("tab");
    setTab(id);
  };
  const openPage = (id: SettingsCategoryId) => {
    sound.play("open");
    // la bande de l'onglet Console mène aussi au stockage (onglet Système)
    if (tabOf(id) !== tab) setTab(tabOf(id));
    setPage(id);
    focusLater(`[data-nav-group="settings-page"] [data-focusable]`);
  };
  const closePage = () => {
    if (!page) return;
    const from = page;
    sound.play("back");
    setPage(null);
    focusLater(`[data-settings-tile="${from}"]`);
  };

  // Q / E (LB / RB) : onglet voisin sur les tuiles, page voisine (du même onglet) sur une page
  useEffect(
    () =>
      input.onTab((d) => {
        const inMain = !!mainRef.current?.contains(document.activeElement);
        if (page) {
          const list = pagesOf(tab);
          const i = list.findIndex((c) => c.id === page);
          const next = list[(i + d + list.length) % list.length];
          if (next.id === page) return "quiet";
          sound.play("tab");
          setPage(next.id);
          focusLater(inMain ? `[data-nav-group="settings-page"] [data-focusable]` : `[data-settings-rail="${next.id}"]`);
        } else {
          const i = TABS.findIndex((t) => t.id === tab);
          const next = TABS[(i + d + TABS.length) % TABS.length];
          chooseTab(next.id);
          focusLater(inMain ? `[data-settings-tile]` : `[data-settings-rail="${next.id}"]`);
        }
        return "quiet";
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tab, page],
  );
  // Retour : d'une page aux tuiles de son onglet ; des tuiles au rail ; du rail, on quitte
  useBack(() => {
    if (page) {
      closePage();
      return true;
    }
    if (!mainRef.current?.contains(document.activeElement)) return false;
    const target = document.querySelector<HTMLElement>(`[data-settings-rail="${tab}"]`);
    if (!target) return false;
    input.focus(target);
    return true;
  });

  const railKey = page ?? tab;

  return (
    // ibox-settings : rail et en-tête resserrés sur les petits écrans Android (styles/android.css)
    // contenu borné et centré avec son rail sur un écran large : des lignes de réglage lisibles
    <div className="ibox-settings grid h-full grid-cols-[17.5rem_minmax(0,92rem)] justify-center gap-7 px-[3rem] pb-6">
      <nav
        className="flex min-h-0 flex-col overflow-y-auto rounded-[1.8rem] bg-white p-3 shadow-[0_6px_0_light-dark(color-mix(in_srgb,var(--key-line)_8%,transparent),rgba(0,0,0,0.3))]"
        data-nav-group="settings-nav"
        // droite : on entre dans la vue affichée ; en bas de la liste, on y reste
        data-nav-right={`[data-nav-group="${page ? "settings-page" : "settings-tiles"}"] [data-focusable]`}
        data-nav-contain="down"
        aria-label="Paramètres"
      >
        {page ? (
          <>
            <button
              data-focusable
              onClick={closePage}
              className="ibox-focusable mb-2 flex w-full items-center gap-3 rounded-full px-1.5 py-1.5 text-left [--ring-radius:999px]"
            >
              <span className="grid size-9 shrink-0 place-items-center rounded-full bg-cream-deep text-ink">
                <Icon name="back" size="1.1em" />
              </span>
              <span className="text-[0.98rem] font-bold text-ink">{currentTab.label}</span>
            </button>
            {pagesOf(tab).map((c) => (
              <RailItem
                key={c.id}
                id={c.id}
                icon={c.icon}
                label={c.label}
                active={c.id === page}
                reduced={reduced}
                onChoose={() => { if (c.id !== page) { sound.play("tab"); setPage(c.id); } }}
              />
            ))}
          </>
        ) : (
          <>
            <div className="mb-2 flex items-center gap-3 rounded-2xl px-2 py-2">
              <Avatar size={44} name={name} choice={avatar} />
              {/* « Paramètres » est déjà le titre de la barre : la carte présente le joueur */}
              <div className="min-w-0">
                <div data-no-i18n className="truncate font-display text-[1.2rem] font-semibold text-ink">{name}</div>
              </div>
            </div>
            {TABS.map((t) => (
              <RailItem key={t.id} id={t.id} icon={t.icon} label={t.label} sub={t.hint} big active={t.id === tab} reduced={reduced} onChoose={() => chooseTab(t.id)} />
            ))}
          </>
        )}
      </nav>

      {/* en haut et en bas de la vue le focus y reste (il partait dans le rail) ; gauche revient au rail */}
      {/* la ligne d'aide (SettingsHelp) se pose sur le bas de la vue */}
      <div className="relative flex min-h-0 flex-col">
      <section
        ref={mainRef}
        // `overflow-x-hidden` : la vue qui glisse en place (24 px) faisait apparaître une barre horizontale
        className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto pr-1 pb-16"
        data-nav-group={page ? "settings-page" : "settings-tiles"}
        data-nav-contain="up down"
        data-nav-left={`[data-settings-rail="${railKey}"]`}
      >
        {/* la vue précédente disparaît aussitôt : la manette ne vise jamais un élément sortant */}
        <motion.div
          key={page ?? `tab-${tab}`}
          initial={first.current ? false : { opacity: 0, x: reduced ? 0 : 24 }}
          animate={{ opacity: 1, x: 0 }}
          // le mouvement est un ressort, l'opacité une courbe brève : la vue est lisible tout de suite
          transition={{ ...SPRING.smooth, opacity: { duration: 0.22, ease: [0.22, 1, 0.36, 1] } }}
        >
          {current ? (
            <>
              <PageHeader icon={current.icon} title={current.label} hint={pageHint(current)} crumb={currentTab.label} onCrumb={closePage} reduced={reduced} />
              <CategoryPage id={current.id} />
            </>
          ) : (
            <>
              <PageHeader icon={currentTab.icon} title={currentTab.label} hint={currentTab.hint} reduced={reduced} />
              {/* onglet Console : l'état de l'appareil en direct, chaque pastille ouvre sa page */}
              {tab === "console" && <ConsoleStrip onOpen={(id) => (visible(id) ? openPage(id) : undefined)} />}
              <div className="grid grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] gap-3.5 px-1" data-nav-group="settings-tile-grid">
                {pagesOf(tab).map((c) => (
                  <Tile key={c.id} category={c} onOpen={() => openPage(c.id)} />
                ))}
              </div>
            </>
          )}
        </motion.div>
      </section>
      <SettingsHelp scope={mainRef} />
      </div>
    </div>
  );
}

/** Indication propre à l'appareil (Remote Play invité seulement : rejoindre). */
function pageHint(c: SettingsCategory): string {
  return c.id === "remoteplay" && !capabilities().remotePlayHost ? "Rejoindre la partie d'un ami sur un PC iBox" : c.hint;
}

/** Entrée du rail : un onglet (gros ; sa phrase en info-bulle) ou une page de l'onglet ouvert. */
function RailItem({ id, icon, label, sub, big, active, reduced, onChoose }: {
  id: string;
  icon: SettingsCategory["icon"];
  label: string;
  sub?: string;
  big?: boolean;
  active: boolean;
  reduced: boolean;
  onChoose: () => void;
}) {
  return (
    <button
      data-focusable
      data-autofocus={active || undefined}
      data-settings-rail={id}
      aria-current={active ? "page" : undefined}
      onClick={onChoose}
      title={sub}
      // à la manette, passer sur une entrée l'affiche (comme les anciens Paramètres)
      onFocus={() => document.documentElement.dataset.input !== "pointer" && onChoose()}
      className={`ibox-focusable relative flex w-full items-center gap-3 rounded-full px-1.5 text-left [--ring-radius:999px] ${big ? "mt-1.5 py-2" : "py-1.5"}`}
    >
      {active && (
        <motion.span
          layoutId={reduced ? undefined : "settings-pill"}
          className="absolute inset-0 rounded-full bg-[var(--accent-soft)]"
          transition={SPRING.snappy}
        />
      )}
      {/* une seule couleur : l'entrée ouverte devient un bonbon fraise cerclé de prune */}
      <span
        className={`relative grid shrink-0 place-items-center rounded-full transition-[transform,background-color] duration-300 ease-[var(--ease-spring)] ${big ? "size-11" : "size-9"} ${active ? "scale-110 bg-[var(--accent-key)] text-[var(--accent-key-on)] shadow-[inset_0_0_0_var(--key-stroke)_var(--key-line),0_3px_0_var(--key-line)] [--icon-facet:#ffffff99]" : "bg-cream-deep text-ink"}`}
      >
        <Icon name={icon} size={big ? "1.3em" : "1.15em"} />
      </span>
      <span className="relative min-w-0">
        <span className={`block font-bold transition-colors duration-200 ${big ? "text-[1.05rem]" : "text-[0.98rem]"} ${active ? "text-ink" : "text-ink-soft"}`}>{label}</span>
      </span>
    </button>
  );
}

/**
 * Tuile d'une page : son icône et son nom, sur une ligne (moins de mots : sa phrase n'est plus
 * écrite dessous, elle passe dans la ligne d'aide quand la tuile est choisie). A ou un clic l'ouvre.
 */
function Tile({ category: c, onOpen }: { category: SettingsCategory; onOpen: () => void }) {
  return (
    <button
      data-focusable
      data-settings-tile={c.id}
      data-note-host=""
      onClick={onOpen}
      className="ibox-focusable ibox-lift flex min-h-[4.6rem] items-center gap-3.5 rounded-[1.6rem] bg-white px-4 py-3 text-left [--ring-radius:1.6rem] shadow-[0_6px_0_light-dark(color-mix(in_srgb,var(--key-line)_8%,transparent),rgba(0,0,0,0.3))]"
    >
      <span className="grid size-12 shrink-0 place-items-center rounded-full bg-cream-deep text-ink">
        <Icon name={c.icon} size="1.35em" />
      </span>
      <span className="font-display text-[1.2rem] leading-tight font-semibold text-ink">{c.label}</span>
      <span className="ibox-note">{pageHint(c)}</span>
    </button>
  );
}

/** En-tête : l'icône dans un bonbon blanc et le titre ; sur une page, le chemin « Onglet › ». */
function PageHeader({ icon, title, hint, crumb, onCrumb, reduced }: {
  icon: SettingsCategory["icon"];
  title: string;
  hint: string;
  crumb?: string;
  onCrumb?: () => void;
  reduced: boolean;
}) {
  return (
    <div className="ibox-settings-head relative mb-4 flex items-center gap-4 px-2 pt-1">
      {/* l'icône se pose avec un petit rebond à chaque vue */}
      <motion.span
        initial={reduced ? false : { scale: 0.7, rotate: -8 }}
        animate={{ scale: 1, rotate: 0 }}
        transition={SPRING.pop}
        className="grid size-16 shrink-0 place-items-center rounded-full bg-white text-ink shadow-[inset_0_0_0_var(--key-stroke)_var(--key-line-soft),0_4px_0_var(--key-line)]"
      >
        <Icon name={icon} size="1.7em" />
      </motion.span>
      <div className="min-w-0">
        {crumb && (
          // à la souris : le chemin ramène aux tuiles (à la manette, Retour)
          <button tabIndex={-1} onClick={onCrumb} className="text-[0.85rem] font-bold text-ink-soft hover:text-ink">
            {`Paramètres › ${crumb}`}
          </button>
        )}
        {/* moins de mots : la phrase de l'en-tête n'est plus écrite, elle reste en info-bulle */}
        <h1 title={hint || undefined} className="font-display text-[2rem] leading-tight font-semibold text-ink">{title}</h1>
      </div>
    </div>
  );
}
