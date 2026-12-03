import { useEffect, useMemo, useState, type ReactNode } from "react";
import { reloadForLanguage } from "@/services/profiles";
import { offeredLanguages } from "@/i18n/languages";
import { usePlatform } from "@/services/platform";
import { useAndroidDevice } from "@/services/androidDevice";
import { retry3D, useThreeD, type ThreeDChoice } from "@/services/render3d";
import { deviceTierOf, presetOf, usePerfBudget, usePerfTier, type PerfPreset } from "@/services/budget";
import { thermalSteps, type PerfTier } from "@/services/device";
import { setTvMode } from "@/services/tvMode";
import { useInteractionMode, type InteractionPreference } from "@/services/interactionMode";
import { useSettings, type GridDensity, type MotionPreference, type ThemePreference } from "@/services/settings";
import { Button, Segmented } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { sound } from "@/services/sound";
import { HomeBackgroundPicker } from "@/components/home/HomeBackgroundPicker";
import { useLibrary } from "@/services/library";
import { PLATFORMS } from "@/domain/platforms";
import type { Game, Platform } from "@/domain/types";
import { usePlatformArt, usePlatformArtStore } from "@/services/platformArt";
import { hasMedia, useMediaUrl } from "@/art/useMediaUrl";
import { APP_THEMES, effectiveTheme, PALETTES } from "@/theme/appThemes";
import { BACKDROP_STEPS, nearestStep } from "@/theme/backdropMix";
import { wallpaperApi } from "@/services/wallpaper";
import { installPack, removePack, switchPack, usePackLibrary, useThemePack, refreshPacks, type InstalledPack } from "@/services/themePack";
import { Modal, MODAL_ACTIONS } from "@/components/ui/Modal";
import { isTauri } from "@/services/native";
import { useForcedDark, useForcedLight } from "@/app/shellState";
import { ArtworkPicker } from "@/components/assets/ArtworkPicker";
import { PlatformGlyph } from "@/components/platform/PlatformGlyph";
import { matchesQuery } from "@/domain/text";
import { isLinux } from "@/services/platform";
import { Group, Row, Toggle } from "./ui";
import { platformOnDevice } from "@/services/capabilities";

// ——— Apparence ———

/** Bureau ou Console (services/interactionMode.ts) ; Automatique suit l'appareil et le mode TV. */
function InteractionGroup() {
  const pref = useSettings((s) => s.interactionMode ?? "auto");
  const set = useSettings((s) => s.set);
  const mode = useInteractionMode();
  // Console : interface agrandie, pensée pour la manette (consoles portables, télévision)
  const note = pref !== "auto" ? undefined : mode === "console" ? "Console sur cet appareil" : "Bureau sur cet appareil";
  return (
    <Group title="Interaction" icon="gamepad">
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

export function DisplayPage() {
  const s = useSettings();
  const forcedLight = useForcedLight();
  const forcedDark = useForcedDark();
  return (
    <>
      <Group title="Langue" icon="globe">
        <Row label="Langue de l'interface">
          {/* langues du registre `src/i18n/` ; leurs noms s'écrivent dans leur propre langue */}
          <Segmented<string>
            label="Langue"
            value={s.language ?? "en"}
            onChange={(v) => {
              if (v === (s.language ?? "en")) return;
              s.set("language", v);
              // on repart toujours du texte d'origine : la fenêtre se recharge
              reloadForLanguage();
            }}
            options={offeredLanguages(s.language).map((l) => ({ value: l.code, label: l.name }))}
          />
        </Row>
      </Group>
      <InteractionGroup />
      <Group title="Mode TV" icon="gamepad">
        <Row label="Mode TV / canapé" note="Interface agrandie, plein écran, curseur masqué : idéal à la manette sur une télévision">
          <Toggle checked={!!s.tvMode} onChange={(v) => setTvMode(v)} label="Mode TV" />
        </Row>
      </Group>
      <Group title="Mode" icon="sparkle">
        {forcedDark && <p className="mb-2 text-[0.82rem] font-semibold text-ink-soft">Ce thème est toujours sombre. Votre choix ci-dessous revient avec un autre thème.</p>}
        {forcedLight && (
          <p className="mb-2 text-[0.82rem] font-semibold text-ink-soft">
            {forcedLight === "pack"
              ? "Ce pack de thème n'a pas d'images pour le mode sombre : iBox reste en clair tant qu'il est actif. Votre choix ci-dessous revient avec un autre thème."
              : "Ce thème est toujours clair. Votre choix ci-dessous revient avec un autre thème."}
          </p>
        )}
        <div data-nav-group="settings-mode" className={`grid grid-cols-3 gap-3 border-none py-1 ${forcedLight || forcedDark ? "opacity-55" : ""}`}>
          {(
            [
              { value: "system", label: "Système", note: isLinux() ? "Suit le système" : "Suit Windows" },
              { value: "light", label: "Clair", note: "Pastels lumineux" },
              { value: "dark", label: "Sombre", note: "Doux pour le soir" },
            ] as { value: ThemePreference; label: string; note: string }[]
          ).map((m) => (
            <ChoiceCard
              key={m.value}
              active={s.theme === m.value}
              onClick={() => s.set("theme", m.value)}
              label={m.label}
              note={m.note}
              preview={<ModePreview mode={m.value} />}
            />
          ))}
        </div>
      </Group>
      <ThemePacksGroup />
      <PalettesGroup />
      <WallpaperGroup />
      <Group title="Tailles" icon="grid">
        <Row label="Taille de l'interface" note="Plus grand pour une télévision">
          <Segmented<string>
            label="Taille de l'interface"
            value={String(s.uiScale ?? 1)}
            onChange={(v) => s.set("uiScale", Number(v))}
            options={[
              { value: "0.9", label: "90 %" },
              { value: "1", label: "100 %" },
              { value: "1.1", label: "110 %" },
              { value: "1.25", label: "125 %" },
            ]}
          />
        </Row>
        <Row label="Taille des jaquettes" note="Grilles des bibliothèques">
          <Segmented<GridDensity>
            label="Taille des jaquettes"
            value={s.gridDensity ?? "standard"}
            onChange={(v) => s.set("gridDensity", v)}
            options={[
              { value: "compact", label: "Compacte" },
              { value: "standard", label: "Standard" },
              { value: "comfortable", label: "Confortable" },
            ]}
          />
        </Row>
        <Row label="Cadres de console" note="Cadre iiDB de la console autour des jaquettes">
          <Toggle checked={s.consoleFrames === true} onChange={(v) => s.set("consoleFrames", v)} label="Cadres de console" />
        </Row>
        <Row label="Boîtiers 3D détaillés" note="Modèles physiques (Switch pour l'instant) ; désactivés, boîtiers simplifiés">
          <Toggle checked={s.classicCases !== true} onChange={(v) => s.set("classicCases", !v)} label="Boîtiers 3D détaillés" />
        </Row>
      </Group>
      <Group title="Performances" icon="chip">
        <PerformanceRow />
        <ThreeDRow />
      </Group>
      <Group title="Animations" icon="motion">
        <Row label="Animations">
          <Segmented<MotionPreference>
            label="Animations"
            value={s.motion}
            onChange={(v) => s.set("motion", v)}
            options={[
              { value: "system", label: "Système" },
              { value: "full", label: "Complètes" },
              { value: "reduced", label: "Réduites" },
            ]}
          />
        </Row>
        <Row label="Fond animé" note="Formes flottantes, illustration qui dérive lentement">
          <Toggle checked={s.animatedBackground !== false} onChange={(v) => s.set("animatedBackground", v)} label="Fond animé" />
        </Row>
        <Row label="Animation de lancement" note="Le boîtier se referme et le disque s'avance avant le jeu">
          <Toggle checked={s.launchAnimation} onChange={(v) => s.set("launchAnimation", v)} label="Animation de lancement" />
        </Row>
      </Group>
      <ConsoleIconsGroup />
    </>
  );
}

function ChoiceCard({ active, onClick, label, note, preview, raw }: {
  active: boolean;
  onClick: () => void;
  label: string;
  note?: string;
  preview: ReactNode;
  /** textes venus des données (nom d'un pack) : jamais traduits */
  raw?: boolean;
}) {
  return (
    <button
      data-focusable
      aria-pressed={active}
      onClick={() => {
        if (!active) sound.play("toggle");
        onClick();
      }}
      className={`ibox-focusable ibox-lift flex h-full w-full flex-col rounded-[1.5rem] bg-white p-2.5 text-left [--ring-radius:1.5rem] ${active ? "shadow-[inset_0_0_0_var(--key-stroke)_var(--key-line-soft),0_4px_0_var(--key-line)]" : "shadow-[0_4px_0_light-dark(color-mix(in_srgb,var(--key-line)_8%,transparent),rgba(0,0,0,0.3))]"}`}
    >
      {preview}
      <div className="mt-2 flex items-center gap-1.5 px-1 text-[0.95rem] font-bold text-ink">
        <span data-no-i18n={raw || undefined}>{label}</span>
        {active && <span className="grid size-5 place-items-center rounded-full bg-[var(--accent-key)] text-[var(--accent-key-on)] shadow-[inset_0_0_0_2px_var(--key-line)]"><Icon name="check" size={12} strokeWidth={3} /></span>}
      </div>
      {note && <div data-no-i18n={raw || undefined} className="px-1 text-[0.76rem] font-semibold text-ink-soft">{note}</div>}
    </button>
  );
}

function ModePreview({ mode }: { mode: ThemePreference }) {
  const light = (
    <div className="flex h-full flex-col gap-1.5 bg-[#F8F7F3] p-2">
      <span className="h-2 w-10 rounded-full bg-[#344459]/20" />
      <div className="flex flex-1 gap-1.5">
        <span className="flex-1 rounded-md bg-white shadow-xs" />
        <span className="flex-1 rounded-md bg-[#E1F1FF]" />
      </div>
    </div>
  );
  const dark = (
    <div className="flex h-full flex-col gap-1.5 bg-[#161a25] p-2">
      <span className="h-2 w-10 rounded-full bg-white/25" />
      <div className="flex flex-1 gap-1.5">
        <span className="flex-1 rounded-md bg-[#1f2433]" />
        <span className="flex-1 rounded-md bg-[#2c3550]" />
      </div>
    </div>
  );
  return (
    <div className="h-20 overflow-hidden rounded-lg ring-1 ring-black/5">
      {mode === "light" ? light : mode === "dark" ? dark : (
        <div className="grid h-full grid-cols-2">
          {light}
          {dark}
        </div>
      )}
    </div>
  );
}

function PalettesGroup() {
  const s = useSettings();
  // un pack choisit ses couleurs : les palettes reviennent avec le thème par défaut
  if (s.themePack) {
    return (
      <Group title="Palette de couleurs" icon="sparkle">
        <Row label="Couleurs du pack" note="Le pack choisit ses couleurs. Choisissez « Default » dans Thème pour retrouver les palettes d'iBox.">
          <span />
        </Row>
      </Group>
    );
  }
  return (
    <Group title="Palette de couleurs" icon="sparkle">
      <div data-nav-group="themes-palettes" className="grid grid-cols-[repeat(auto-fill,minmax(12rem,1fr))] gap-3 border-none py-1">
        {PALETTES.map((t) => (
          <ChoiceCard
            key={t.id}
            active={effectiveTheme(s) === t.id}
            onClick={() => s.set("appTheme", t.id)}
            label={t.name}
            note={t.note}
            preview={<ThemeMiniature colors={t.colors} />}
          />
        ))}
      </div>
    </Group>
  );
}

/**
 * Thème : « Par défaut » (iBox et ses palettes) ou un pack de thème installé (services/themePack.ts,
 * docs/THEME-PACKS.md). Un pack remplace images, sons, musique et curseur ; iBox n'en fournit aucun.
 * On en ajoute depuis une archive `.ibxpack` ou un dossier, on passe de l'un à l'autre d'un appui.
 */
function ThemePacksGroup() {
  const s = useSettings();
  const packs = usePackLibrary((l) => l.packs);
  const loaded = usePackLibrary((l) => l.loaded);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<InstalledPack | null>(null);
  const [adding, setAdding] = useState(false);
  // problème du pack actif (fichier illisible…) : affiché ici plutôt que perdu
  const packError = useThemePack((p) => (s.themePack ? p.error : null));
  const native = isTauri();
  useEffect(() => { if (!loaded) void refreshPacks(); }, [loaded]);
  const run = async (fn: () => Promise<unknown>, cue: "select" | "save" | "off" = "select") => {
    setError(null);
    setBusy(true);
    try {
      const done = await fn();
      if (done !== null) sound.play(cue);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      sound.play("error");
    } finally {
      setBusy(false);
    }
  };
  const palette = PALETTES.find((t) => t.id === (s.themePack ? s.paletteBeforePack : s.appTheme)) ?? APP_THEMES[0];
  return (
    <Group title="Thème" icon="image">
      <p className="mb-3 text-[0.82rem] font-semibold text-ink-soft">
        Un pack de thème remplace les images, les sons, la musique et le curseur d'iBox. Il s'installe depuis une archive .ibxpack ou un dossier de votre PC ; iBox en garde une copie et n'en fournit aucun.
      </p>
      <div data-nav-group="themes-packs" className="grid auto-rows-fr grid-cols-[repeat(auto-fill,minmax(12rem,1fr))] gap-3 border-none py-1">
        <ChoiceCard
          active={!s.themePack}
          onClick={() => void run(() => switchPack(null))}
          label="Default"
          preview={<ThemeMiniature colors={palette.colors} />}
          raw
        />
        {packs.map((p) => (
          <div key={p.id} className="relative h-full">
            <ChoiceCard
              active={s.themePack === p.id}
              onClick={() => void run(() => switchPack(p.id))}
              label={p.manifest.name}
              preview={<PackPreview pack={p} />}
              raw
            />
            <button
              data-focusable
              aria-label={`Désinstaller ${p.manifest.name}`}
              title="Désinstaller"
              onClick={() => { sound.play("open"); setRemoving(p); }}
              className="ibox-focusable ibox-key absolute top-4 right-4 grid size-8 place-items-center rounded-full! text-[var(--tone-red-ink)] [--ring-radius:999px]"
            >
              <Icon name="trash" size="0.95em" />
            </button>
          </div>
        ))}
        {/* ajouter un pack : une carte comme les autres, qui propose archive ou dossier */}
        <ChoiceCard
          active={false}
          onClick={() => { if (native) setAdding(true); }}
          label="Ajouter un pack"
          preview={
            <div className="grid h-20 place-items-center rounded-2xl border-2 border-dashed border-ink/20 text-ink-soft">
              <Icon name="plus" size="1.8em" />
            </div>
          }
        />
      </div>
      {!native && <p className="mt-2 text-[0.78rem] font-semibold text-ink-soft">Les packs s'installent dans l'application iBox.</p>}
      {adding && (
        <Modal title="Ajouter un pack" onClose={() => setAdding(false)} width="30rem">
          <div className="grid grid-cols-2 gap-3">
            <Button size="lg" icon="download" variant="primary" autoFocusScreen disabled={busy} onClick={() => { setAdding(false); void run(() => installPack("file"), "save"); }}>Fichier .ibxpack</Button>
            <Button size="lg" icon="folder" disabled={busy} onClick={() => { setAdding(false); void run(() => installPack("folder"), "save"); }}>Dossier</Button>
          </div>
        </Modal>
      )}
      {(error ?? packError) && <p role="alert" data-no-i18n className="mt-2 text-[0.85rem] font-bold text-peach-deep">{error ?? packError}</p>}
      {removing && (
        <Modal title={`Désinstaller « ${removing.manifest.name} » ?`} onClose={() => setRemoving(null)} width="30rem">
          <p className="text-[0.95rem] font-semibold text-ink-soft">
            {s.themePack === removing.id ? "iBox retire sa copie du pack et revient au thème par défaut." : "iBox retire sa copie du pack."}{" "}
            {"Votre archive ou votre dossier d'origine ne sont pas touchés : vous pourrez le réinstaller."}
          </p>
          <div className={MODAL_ACTIONS}>
            <Button variant="ghost" autoFocusScreen onClick={() => setRemoving(null)}>Garder</Button>
            <Button variant="primary" tone="red" icon="trash" onClick={() => { const p = removing; setRemoving(null); void run(() => removePack(p.id), "off"); }}>Désinstaller</Button>
          </div>
        </Modal>
      )}
    </Group>
  );
}

/** Aperçu d'un pack : son image, sinon un bandeau neutre avec son initiale. */
function PackPreview({ pack }: { pack: InstalledPack }) {
  return (
    <div className="grid h-20 place-items-center overflow-hidden rounded-2xl bg-cream-deep">
      {pack.preview ? (
        <img src={pack.preview} alt="" draggable={false} className="size-full object-cover" />
      ) : (
        <span className="font-display text-[2rem] font-bold text-ink-soft">{pack.manifest.name.slice(0, 1).toUpperCase()}</span>
      )}
    </div>
  );
}

function WallpaperGroup() {
  const s = useSettings();
  const games = useLibrary((l) => l.realGames);
  const rows = usePlatformArtStore((a) => a.rows);
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(24);
  const [wallError, setWallError] = useState<string | null>(null);
  const heroGames = useMemo(
    () => games.filter((g) => hasMedia(g, "hero")).sort((a, b) => a.sortTitle.localeCompare(b.sortTitle)),
    [games],
  );
  const shownHeroes = heroGames.filter((g) => matchesQuery(g.title, query));
  const heroPlatforms = PLATFORMS.filter((p) => platformOnDevice(p.id) && rows.some((r) => r.platformId === p.id && r.slot === "platform_hero"));
  const homeOnly = false;
  const [homePicker, setHomePicker] = useState(false);
  const bg = s.customBackground;
  const style = s.backgroundStyle ?? "ambient";
  const chooseArt = (art: { type: "platform"; platformId: string } | { type: "game"; gameId: string }) => s.set("customBackground", art);

  const chooseFile = async () => {
    setWallError(null);
    try {
      if (await wallpaperApi.choose()) {
        s.set("customBackground", { type: "file", stamp: Date.now() });
        s.set("backgroundStyle", "image");
        sound.play("select");
      }
    } catch (e) {
      setWallError(e instanceof Error ? e.message : String(e));
    }
  };
  const clearFile = async () => {
    await wallpaperApi.clear().catch(() => undefined);
    s.set("customBackground", null);
  };

  return (
    <Group title="Fond d'écran" icon="front">
      <Row label="Fond de l’accueil" note="Un fond rien que pour l’écran d’accueil : motifs iBox, illustrations de jeux, galerie en ligne ou votre image">
        <Button icon="home" onClick={() => setHomePicker(true)}>Choisir…</Button>
      </Row>
      {homePicker && <HomeBackgroundPicker onClose={() => setHomePicker(false)} />}
      <Row label="Visibilité des fonds" note="Accueil, bibliothèques et fiches : à quel point l'image se voit sous les voiles et le verre posés dessus">
        <Segmented<string>
          label="Visibilité des fonds"
          value={String(nearestStep(s.backdropVisibility))}
          onChange={(v) => s.set("backdropVisibility", Number(v))}
          options={[
            { value: String(BACKDROP_STEPS[0]), label: "Discrète" },
            { value: String(BACKDROP_STEPS[1]), label: "Douce" },
            { value: String(BACKDROP_STEPS[2]), label: "Marquée" },
            { value: String(BACKDROP_STEPS[3]), label: "En grand" },
          ]}
        />
      </Row>
      <Row label="Panneau transparent sur les fiches" note="Fiche d'un jeu : la zone des touches devient du verre clair, l'illustration passe au travers">
        <Toggle checked={s.clearSheet === true} onChange={(v) => s.set("clearSheet", v)} label="Panneau transparent sur les fiches" />
      </Row>
      {!homeOnly && <div data-nav-group="settings-bg-style" className="grid grid-cols-3 gap-3 border-none py-1">
        {(
          [
            { value: "ambient", label: "Jeu sélectionné", note: "Le fond suit vos jeux", icon: "shelf" },
            { value: "image", label: "Image choisie", note: "Une illustration fixe", icon: "front" },
            { value: "calm", label: "Halos seuls", note: "Couleurs douces, rien d'autre", icon: "sparkle" },
          ] as const
        ).map((o) => (
          <ChoiceCard
            key={o.value}
            active={style === o.value}
            onClick={() => s.set("backgroundStyle", o.value)}
            label={o.label}
            note={o.note}
            preview={
              <div className="grid h-20 place-items-center rounded-2xl bg-cream-deep text-ink">
                <Icon name={o.icon} size="2em" />
              </div>
            }
          />
        ))}
      </div>}
      {style === "image" && (
        <div className="border-none pt-2">
          {!homeOnly && <p className="mt-3 mb-2 text-[0.78rem] font-extrabold text-ink-soft">Votre image</p>}
          {!homeOnly && <div className="flex flex-wrap items-center gap-3">
            <Button icon="folder" onClick={() => void chooseFile()}>
              {bg?.type === "file" ? "Choisir une autre image…" : "Choisir une image sur le PC…"}
            </Button>
            {bg?.type === "file" && (
              <Button icon="x" onClick={() => void clearFile()}>
                Retirer mon image
              </Button>
            )}
            <span className="text-[0.78rem] font-semibold text-ink-soft">PNG, JPEG, WebP ou GIF. iBox en garde une copie ; l'original n'est pas touché.</span>
          </div>}
          {wallError && <p className="mt-2 text-[0.85rem] font-bold text-peach-deep">{wallError}</p>}

          {heroPlatforms.length > 0 && (
            <>
              <p className="mt-5 mb-2 text-[0.78rem] font-extrabold text-ink-soft">Consoles</p>
              <div data-nav-group="themes-bg-platforms" className="grid grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] gap-3">
                {heroPlatforms.map((p) => (
                  <BgChoice key={p.id} active={bg?.type === "platform" && bg.platformId === p.id} onClick={() => chooseArt({ type: "platform", platformId: p.id })} label={p.shortName}>
                    <PlatformHeroThumb platformId={p.id} />
                  </BgChoice>
                ))}
              </div>
            </>
          )}

          <div className="mt-5 mb-2 flex flex-wrap items-center justify-between gap-3">
            <p className="text-[0.78rem] font-extrabold text-ink-soft">Illustrations de vos jeux · {heroGames.length}</p>
            <input
              data-focusable
              aria-label="Rechercher une illustration"
              placeholder="Rechercher un jeu"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setLimit(24);
              }}
              className="ibox-focusable w-64 rounded-full bg-cream-deep px-4 py-2 text-[0.9rem] font-semibold"
            />
          </div>
          <div data-nav-group="themes-bg-games" className="grid grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] gap-3">
            {shownHeroes.slice(0, limit).map((g) => (
              <BgChoice key={g.id} active={bg?.type === "game" && bg.gameId === g.id} onClick={() => chooseArt({ type: "game", gameId: g.id })} label={g.title}>
                <GameHeroThumb game={g} />
              </BgChoice>
            ))}
          </div>
          {shownHeroes.length === 0 && <p className="text-[0.85rem] font-semibold text-ink-soft">Aucune illustration trouvée.</p>}
          {shownHeroes.length > limit && (
            <div className="mt-3">
              <Button icon="plus" onClick={() => setLimit(limit + 48)}>
                Afficher plus ({shownHeroes.length - limit})
              </Button>
            </div>
          )}
        </div>
      )}
    </Group>
  );
}

function ConsoleIconsGroup() {
  const android = usePlatform((p) => !!p.android);
  const [iconFor, setIconFor] = useState<Platform | null>(null);
  return (
    <Group title="Icônes des consoles" icon="gamepad" note={android ? "Galerie iiDB ou image de votre appareil. Votre choix reste prioritaire sur les mises à jour." : "Galerie iiDB ou image de votre PC. Votre choix reste prioritaire sur les mises à jour."}>
      <div data-nav-group="themes-icons" className="grid grid-cols-[repeat(auto-fill,minmax(8rem,1fr))] gap-3 border-none py-1">
        {PLATFORMS.filter((p) => platformOnDevice(p.id)).map((p) => (
          <button
            key={p.id}
            data-focusable
            onClick={() => setIconFor(p)}
            className="ibox-focusable ibox-lift flex flex-col items-center gap-2 rounded-[1.2rem] bg-cream-deep/60 p-3 [--ring-radius:1.2rem]"
          >
            <PlatformIconThumb platformId={p.id} />
            <span className="w-full truncate text-center text-[0.82rem] font-bold text-ink">{p.shortName}</span>
          </button>
        ))}
      </div>
      {iconFor && <ArtworkPicker platform={iconFor} slot="platform_icon" onClose={() => setIconFor(null)} />}
    </Group>
  );
}

/** Aperçu d'une palette : son fond, et ses couleurs en bonbons cerclés de prune. */
function ThemeMiniature({ colors }: { colors: string[] }) {
  const [bgc, ...candies] = colors;
  return (
    <div className="flex h-20 items-center justify-center gap-2 rounded-2xl" style={{ background: bgc }}>
      {candies.map((col, i) => (
        <span key={i} className="size-9 rounded-full shadow-[inset_0_0_0_var(--key-stroke)_var(--key-line),inset_0_-5px_0_color-mix(in_srgb,var(--key-line)_14%,transparent),0_3px_0_var(--key-line)]" style={{ background: col }} />
      ))}
    </div>
  );
}

function PlatformIconThumb({ platformId }: { platformId: string }) {
  const url = usePlatformArt(platformId, "platform_icon");
  const p = PLATFORMS.find((x) => x.id === platformId)!;
  return (
    <span className={`grid size-16 place-items-center ${url ? "" : "overflow-hidden rounded-2xl bg-white shadow-sm"}`} style={{ color: p.theme.deep }}>
      {url ? <img src={url} alt="" className="h-full w-full object-contain drop-shadow-[0_4px_8px_rgba(10,20,40,0.2)]" /> : <PlatformGlyph glyph={p.glyph} size={30} strokeWidth={2.5} />}
    </span>
  );
}

function BgChoice({ active, onClick, label, children }: { active: boolean; onClick: () => void; label: string; children: ReactNode }) {
  return (
    <button
      data-focusable
      onClick={onClick}
      title={label}
      aria-label={label}
      className={`ibox-focusable ibox-lift aspect-[16/7] overflow-hidden rounded-lg bg-cream-deep [--ring-radius:var(--radius-lg)] ${active ? "ring-3 ring-[var(--accent)]" : ""}`}
    >
      {children}
    </button>
  );
}

function PlatformHeroThumb({ platformId }: { platformId: string }) {
  const url = usePlatformArt(platformId, "platform_hero");
  return url ? <img src={url} alt="" className="h-full w-full object-cover" loading="lazy" /> : null;
}

function GameHeroThumb({ game }: { game: Game }) {
  const url = useMediaUrl(game, "hero");
  return url ? <img src={url} alt="" className="h-full w-full object-cover" loading="lazy" /> : null;
}

/**
 * Performances : un seul réglage pour les effets de l'interface et le rendu 3D
 * (`services/budget.ts`). Automatique suit l'appareil (palier), la chaleur et la batterie.
 */
function PerformanceRow() {
  const s = useSettings();
  const preset = presetOf(s);
  const platform = usePlatform();
  const android = platform.android === true;
  const budget = usePerfBudget();
  // phrases entières (traduites telles quelles)
  const AUTO_ANDROID: Record<PerfTier, string> = {
    full: "Automatique : tous les effets pour l'instant.",
    handheld: "Automatique : tous les effets, cette console Android est assez puissante. L'étagère 3D suit la fréquence de l'écran et reste au repos quand rien ne bouge.",
    lite: "Automatique : allégé, sur cette console Android (flous et ombres allégés, étagère 3D dessinée seulement quand elle bouge).",
    low: "Automatique : allégé, console Android modeste (flous et ombres allégés, étagère 3D plus légère à 30 images par seconde).",
    minimal: "Automatique : allégé, console Android d'entrée de gamme (flous et ombres allégés, vue en jaquettes à la place de l'étagère 3D).",
  };
  const NOTES: Record<PerfPreset, string> = {
    auto: "",
    quality: "Tous les effets, rendu 3D affiné jusqu'à ×1,5, au rythme de l'écran.",
    balanced: "Tous les effets, étagère 3D à 60 images par seconde et au repos quand rien ne bouge. Pour les consoles portables puissantes et les ordinateurs portables.",
    light: "Pour les petites machines : flous remplacés par des aplats, ombres simplifiées, étagère 3D à la définition de l'écran, dessinée seulement quand elle bouge.",
    battery: "Comme Allégé, à 30 images par seconde : la batterie dure plus longtemps.",
  };
  const autoNote =
    budget.profile === "battery"
      ? android
        ? "Automatique : économie pour l'instant, avec l'économiseur d'énergie d'Android (30 images par seconde)."
        : "Automatique : économie pour l'instant, sur batterie (30 images par seconde)."
      : android
        ? AUTO_ANDROID[budget.tier]
        : budget.light
          ? "Automatique : allégé, sur cette console portable (flous et ombres allégés, étagère 3D dessinée seulement quand elle bouge)."
          : budget.tier === "handheld"
            ? "Automatique : tous les effets, cette console portable est assez puissante. L'étagère 3D reste à 60 images par seconde et au repos quand rien ne bouge."
            : "Automatique : tous les effets pour l'instant. Allégé tout seul sur un Steam Deck et les consoles portables modestes, économie sur batterie.";
  return (
    <>
      <Row label="Performances" note={preset === "auto" ? autoNote : NOTES[preset]}>
        <Segmented<PerfPreset>
          label="Performances"
          value={preset}
          onChange={(v) => s.set("perfPreset", v)}
          options={[
            { value: "auto", label: "Automatique" },
            { value: "quality", label: "Qualité" },
            { value: "balanced", label: "Équilibré" },
            { value: "light", label: "Allégé" },
            { value: "battery", label: "Économie" },
          ]}
        />
      </Row>
      {android && <DeviceTierRow />}
    </>
  );
}

// phrases entières (traduites telles quelles)
const TIER_TITLE: Record<PerfTier, string> = { full: "Palier complet", handheld: "Palier fort", lite: "Palier allégé", low: "Palier modeste", minimal: "Palier minimal" };

/** Console Android : appareil et puce reconnus, palier choisi, chaleur. */
function DeviceTierRow() {
  const platform = usePlatform();
  const thermal = useAndroidDevice((st) => st?.thermal ?? 0);
  const tier = usePerfTier();
  const base = deviceTierOf(platform);
  const chip = platform.device?.chip;
  const steps = thermalSteps(thermal);
  const note =
    steps > 0 && tier !== base
      ? "La console chauffe : un palier de moins pour l'instant, le temps qu'elle refroidisse."
      : chip && !chip.known
        ? "Puce absente de la table d'iBox : palier choisi d'après la mémoire et le processeur graphique."
        : "Choisi d'après la puce et la mémoire de la console.";
  return (
    <Row label={TIER_TITLE[tier]} note={note}>
      <span data-no-i18n className="text-right text-[0.85rem] font-semibold text-ink-soft">
        {[platform.device?.name, chip?.name ?? chip?.soc, chip?.memoryMb ? `${Math.round(chip.memoryMb / 1024)} Go` : null].filter(Boolean).join(" · ")}
      </span>
    </Row>
  );
}

/**
 * Étagère 3D ou vue en jaquettes (`services/render3d.ts`) : sur un appareil sans WebGL, trop
 * modeste, ou dont la 3D s'est arrêtée, iBox montre la même bibliothèque en jaquettes.
 */
function ThreeDRow() {
  const choice = useSettings((s) => s.threeD ?? "auto");
  const set = useSettings((s) => s.set);
  const state = useThreeD(usePerfTier());
  // phrases entières (traduites telles quelles)
  const note =
    state.reason === "missing"
      ? "WebGL n'est pas disponible sur cet appareil : vue en jaquettes à la place de l'étagère 3D."
      : state.reason === "lost"
        ? "La 3D s'est arrêtée deux fois (contexte graphique perdu) : vue en jaquettes jusqu'au prochain démarrage."
        : choice === "off"
          ? "Vue en jaquettes partout : étagère, collections et fiches sans 3D. Le plus léger pour les petites machines."
          : choice === "on"
            ? "Étagère et boîtiers en 3D, même sur un appareil modeste."
            : state.reason === "tier"
              ? "Automatique : vue en jaquettes, cet appareil est trop modeste pour l'étagère 3D."
              : state.reason === "software"
                ? "Automatique : vue en jaquettes, la carte graphique n'est pas accélérée (rendu logiciel)."
                : "Automatique : 3D active. Elle laisse sa place à la vue en jaquettes si WebGL manque, si la 3D s'arrête ou sur les appareils les plus modestes.";
  return (
    <Row label="Étagère 3D" note={note}>
      {state.reason === "lost" ? (
        <Button icon="reset" onClick={retry3D}>
          Réessayer la 3D
        </Button>
      ) : (
        <Segmented<ThreeDChoice>
          label="Étagère 3D"
          value={choice}
          onChange={(v) => set("threeD", v)}
          options={[
            { value: "auto", label: "Automatique" },
            { value: "on", label: "Activée" },
            { value: "off", label: "Jaquettes" },
          ]}
        />
      )}
    </Row>
  );
}

