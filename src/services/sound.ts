import { GLASS_STEPS, glassOutput, playGlass } from "./glass";
import { useSettings } from "./settings";

/**
 * Sons d'interface d'iBox : la famille « Verre aérien » (`glass.ts`).
 *
 * Entièrement synthétisée (Web Audio, aucun fichier, aucun son officiel), en ré majeur
 * pentatonique : notes de verre douces, nappes, souffles d'air, salle ample et écho gauche-droite
 * lointain. La hiérarchie va du plus discret (déplacement, simple appui, presque secs) au plus
 * présent (confirmation, notification, lancement) ; l'erreur reste douce, dans le grave. Les
 * grandes destinations ont chacune leur signature. Les sons répétés varient légèrement (hauteur,
 * niveau) pour ne pas fatiguer. Trois styles de navigation (verre, bulles, gamme ; la valeur
 * « bois » du réglage désigne le verre) et des variantes tournantes pour le lancement, les
 * notifications et les messages donnent de la diversité sans changer de famille.
 *
 * Un fichier peut remplacer n'importe quelle cue via `registerSoundFile`.
 * L'ambiance des menus appartient à la même famille : `ambience.ts`, pilotée par `music.ts`.
 */
export const SOUND_CUES = [
  // navigation
  "move", "tap", "select", "confirm", "save", "back", "open", "close", "tab", "view",
  // destinations
  "home", "settings", "friends", "bell", "profile", "search", "menu", "enter", "power", "minimize",
  // états
  "toggle", "on", "off", "favorite", "unfavorite", "delete", "error",
  // événements
  "notify", "message", "success", "launch", "clip",
  // sons « physiques » des boîtiers et des carnets
  "caseOpen", "caseClose", "trayOpen", "trayClose", "mediaOut", "mediaIn", "pull", "page", "bookOpen", "bookClose",
  // gestes plus précis, utiles surtout aux packs (sans fichier à eux : `PARENT`)
  "pageTurn", "limit", "swap", "grab", "drop",
  // variantes de navigation (styles « bulles » et « gamme ») et gestes fins
  "moveDrop", "moveScale", "hoverCard", "scrollFast", "typeKey", "tabSwap", "sliderTick",
  "selectBubble", "confirmBell", "backBubble", "cancel", "check",
  // fiches et fenêtres
  "sheetOpen", "sheetClose", "panelSlide", "popup", "ask",
  // lancer, revenir
  "launchStar", "launchChannel", "gameExit", "startup", "shutdown", "wake",
  // amis et communauté
  "friendOnline", "friendOffline", "invite", "messageSent", "messageBubble", "reaction", "remoteJoin", "remoteLeave",
  // salons Netplay, Mon PC
  "lobbyJoin", "lobbyLeave", "lobbyStart", "myPcEnd",
  // succès et tâches
  "achievement", "achievementRare", "mastery", "downloadDone", "installDone", "syncDone", "rating", "collectAdd", "snapshot",
  // alertes
  "notifySoft", "reminder", "update", "warn", "oops", "denied", "batteryLow",
  // manettes
  "padOn", "padOff", "player2",
  // connexions de la console (Wi-Fi, Bluetooth)
  "netSearch", "netOn", "netOff", "btOn", "btOff",
] as const;
export type SoundCue = (typeof SOUND_CUES)[number];

/** Silence après lequel le contexte audio des sons d'interface s'endort. */
const IDLE_SUSPEND_MS = 15000;

/**
 * Cues précises → cue générale dont elles prennent le fichier si un pack a remplacé l'une sans
 * connaître l'autre : un pack d'avant ces cues garde ses sons aux mêmes endroits.
 */
export const PARENT = {
  pageTurn: "tab", limit: "tap", swap: "view", grab: "open", drop: "select",
  moveDrop: "move", moveScale: "move", hoverCard: "move", scrollFast: "move", typeKey: "tap", tabSwap: "tab", sliderTick: "tap",
  selectBubble: "select", confirmBell: "confirm", backBubble: "back", cancel: "back", check: "toggle",
  sheetOpen: "open", sheetClose: "close", panelSlide: "open", popup: "open", ask: "open",
  launchStar: "launch", launchChannel: "launch", gameExit: "home", startup: "home", shutdown: "power", wake: "home",
  friendOnline: "notify", friendOffline: "notify", invite: "notify", messageSent: "confirm", messageBubble: "message", reaction: "select", remoteJoin: "notify", remoteLeave: "notify",
  lobbyJoin: "select", lobbyLeave: "back", lobbyStart: "launch", myPcEnd: "close",
  achievement: "success", achievementRare: "success", mastery: "success", downloadDone: "success", installDone: "success", syncDone: "success",
  rating: "select", collectAdd: "select", snapshot: "clip",
  notifySoft: "notify", reminder: "notify", update: "notify", warn: "error", oops: "error", denied: "error", batteryLow: "notify",
  padOn: "on", padOff: "off", player2: "on",
  netSearch: "notify", netOn: "success", netOff: "notify", btOn: "on", btOff: "off",
} as const satisfies Partial<Record<SoundCue, SoundCue>>;
const parentOf = (cue: SoundCue): SoundCue => (PARENT as Partial<Record<SoundCue, SoundCue>>)[cue] ?? cue;
/** Cues qui prennent aussi la voix de leur cue générale (sans voix à elles). */
export const SHARED_VOICE = { pageTurn: "tab", swap: "view" } as const satisfies Partial<Record<SoundCue, SoundCue>>;


/** Niveau du verre pour un volume de 1 : même sonie perçue que l'ancienne famille (mesuré). */
const GLASS_LEVEL = 0.9 * 0.36;
/** Sons « en escalier » : la note suit la position (curseurs) ou monte et descend (gamme). */
const STEPPED: ReadonlySet<SoundCue> = new Set(["moveScale", "sliderTick"]);

/** Style de navigation : quelles voix prennent les gestes de base. */
export type SoundStyle = "bois" | "bulles" | "gamme";
const STYLES: Record<SoundStyle, Partial<Record<SoundCue, SoundCue>>> = {
  bois: {},
  bulles: { move: "moveDrop", select: "selectBubble", back: "backBubble", tab: "tabSwap", confirm: "confirmBell", error: "oops" },
  gamme: { move: "moveScale", tab: "tabSwap" },
};
/** Variantes qui tournent (jamais deux fois de suite la même) : la cue de base en fait partie. */
const ROTATIONS: Partial<Record<SoundCue, readonly SoundCue[]>> = {
  launch: ["launch", "launchStar", "launchChannel"],
  notify: ["notify", "notifySoft"],
  message: ["message", "messageBubble"],
};

/** Variation aléatoire de hauteur (centièmes de demi-ton) des sons les plus répétés. */
const DRIFT: Partial<Record<SoundCue, number>> = {
  move: 14, tap: 14, tab: 8, toggle: 8, on: 5, off: 5, select: 5, back: 5, page: 0,
  moveDrop: 14, tabSwap: 8, check: 5, selectBubble: 5, backBubble: 5, scrollFast: 20, typeKey: 30, hoverCard: 10,
};
/** Écart minimal (ms) entre deux déclenchements de la même cue. */
const GAP: Partial<Record<SoundCue, number>> = { move: 45, tap: 40, hoverCard: 90, scrollFast: 35, typeKey: 30, sliderTick: 30 };
/** Carillons d'événements : un seul à la fois, pour qu'ils ne se recouvrent pas. */
const CHIMES: ReadonlySet<SoundCue> = new Set([
  "notify", "message", "success", "clip", "notifySoft", "messageBubble", "friendOnline", "friendOffline", "invite", "reminder", "update",
  "achievement", "achievementRare", "mastery", "downloadDone", "installDone", "syncDone", "padOn", "padOff", "player2", "netSearch", "netOn", "netOff", "btOn", "btOff", "remoteJoin",
  "remoteLeave", "lobbyJoin", "lobbyLeave", "lobbyStart", "batteryLow", "wake", "myPcEnd",
]);
const CHIME_GAP = 450;

class SoundManager {
  private ctx: AudioContext | null = null;
  private files = new Map<SoundCue, AudioBuffer[]>();
  private filesEpoch = 0;
  /** Dernier fichier joué de chaque cue. */
  private readonly lastFile = new Map<SoundCue, number>();
  private lastPlayed = new Map<SoundCue, number>();
  private lastChime = 0;
  /** Horodatage du dernier son joué (sert au son par défaut des éléments cliquables). */
  private lastAny = 0;
  private background = false;
  private idleTimer = 0;

  private context(): AudioContext | null {
    if (typeof window === "undefined" || !("AudioContext" in window)) return null;
    if (!this.ctx) this.ctx = new AudioContext();
    if (this.ctx.state === "suspended") void this.ctx.resume();
    // un contexte ouvert garde le fil audio de Chromium éveillé (même muet) : endormi quelques
    // secondes après le dernier son (assez pour finir le son de démarrage d'un pack), il ne
    // coûte plus rien pendant une partie
    const ctx = this.ctx;
    window.clearTimeout(this.idleTimer);
    this.idleTimer = window.setTimeout(() => void ctx.suspend().catch(() => undefined), IDLE_SUSPEND_MS);
    return ctx;
  }

  /** Fenêtre principale masquée (zone de notification) : plus aucun son d'interface. */
  setBackground(value: boolean): void {
    this.background = value;
  }

  /** Remplace la voix synthétisée d'une cue par un fichier audio. */
  async registerSoundFile(cue: SoundCue, url: string | string[]): Promise<void> {
    const ctx = this.context();
    if (!ctx) return;
    const epoch = this.filesEpoch;
    const read = async (u: string) => {
      const res = await fetch(u);
      if (!res.ok) throw new Error(`Son introuvable : ${u}`);
      return ctx.decodeAudioData(await res.arrayBuffer());
    };
    const buffers = await Promise.all((Array.isArray(url) ? url : [url]).map(read));
    // pack retiré pendant le décodage : ses sons ne reviennent pas
    if (epoch === this.filesEpoch) this.files.set(cue, buffers);
  }

  /** Un des fichiers de la cue (ou de sa cue générale), jamais deux fois de suite le même s'il y en a plusieurs. */
  private pick(cue: SoundCue): AudioBuffer | undefined {
    const list = this.files.get(cue) ?? this.files.get(parentOf(cue));
    if (!list?.length) return undefined;
    const last = this.lastFile.get(cue) ?? -1;
    const i = list.length === 1 ? 0 : last < 0 ? Math.floor(Math.random() * list.length) : (last + 1 + Math.floor(Math.random() * (list.length - 1))) % list.length;
    this.lastFile.set(cue, i);
    return list[i];
  }

  /** Rend leur voix synthétisée à toutes les cues remplacées par un fichier (pack de thème retiré). */
  clearSoundFiles(): void {
    this.filesEpoch++;
    this.files.clear();
  }

  /** Voix synthétisée d'une cue : style de navigation choisi, puis variantes tournantes. */
  private voiceOf(cue: SoundCue): SoundCue {
    const style = useSettings.getState().soundStyle ?? "bois";
    const styled = STYLES[style]?.[cue] ?? cue;
    const turns = ROTATIONS[styled];
    if (!turns) return styled;
    const last = this.lastTurn.get(styled);
    const choices = turns.filter((c) => c !== last);
    const pick = choices[Math.floor(Math.random() * choices.length)];
    this.lastTurn.set(styled, pick);
    return pick;
  }
  private readonly lastTurn = new Map<SoundCue, SoundCue>();
  /** Marche courante du déplacement « en gamme » (monte puis redescend). */
  private scaleStep = -1;
  private scaleDir = 1;
  private nextScaleStep(): number {
    const top = 6;
    this.scaleStep += this.scaleDir;
    if (this.scaleStep > top) (this.scaleStep = top - 1), (this.scaleDir = -1);
    if (this.scaleStep < 0) (this.scaleStep = 1), (this.scaleDir = 1);
    return this.scaleStep;
  }

  /**
   * Joue une cue. `step` (0 à 1) place la note des sons « en escalier » (curseurs) ; sans lui, le
   * déplacement en gamme monte et redescend tout seul.
   */
  play(cue: SoundCue, step?: number): void {
    const now = performance.now();
    // un son a été demandé pour ce geste, même s'il reste muet : pas de son par défaut en plus
    this.lastAny = now;
    const { soundEnabled, soundVolume } = useSettings.getState();
    if (!soundEnabled || soundVolume <= 0) return;
    if (this.background || (typeof document !== "undefined" && document.hidden)) return;

    // Anti-mitraillage (déplacements rapides) et carillons qui ne se recouvrent pas
    if (now - (this.lastPlayed.get(cue) ?? -1e9) < (GAP[cue] ?? 20)) return;
    if (CHIMES.has(cue)) {
      if (now - this.lastChime < CHIME_GAP) return;
      this.lastChime = now;
    }
    this.lastPlayed.set(cue, now);

    const ctx = this.context();
    if (!ctx) return;
    const file = this.pick(cue);
    if (file) {
      const out = glassOutput(ctx, soundVolume * 0.9, cue);
      const src = ctx.createBufferSource();
      src.buffer = file;
      src.connect(out);
      src.start();
      return;
    }

    const voice = this.voiceOf(cue);
    const drift = DRIFT[voice] ?? 0;
    const detune = drift ? (Math.random() * 2 - 1) * drift : 0;
    const level = drift ? 0.94 + Math.random() * 0.12 : 1;
    const out = glassOutput(ctx, soundVolume * GLASS_LEVEL * level, voice);
    const marche = STEPPED.has(voice) ? (step !== undefined ? step * (GLASS_STEPS.length - 1) : this.nextScaleStep()) : null;
    playGlass(ctx, voice, out, ctx.currentTime + 0.005, detune, marche);
  }

  /**
   * Son par défaut de tout ce qui se clique : si un bouton, un lien ou une case n'a joué aucun
   * son pendant son clic, il reçoit le petit « tap ». À appeler une fois par fenêtre.
   */
  attachClicks(): () => void {
    const onClick = (e: MouseEvent) => {
      const target = e.target instanceof Element ? e.target.closest(CLICKABLE) : null;
      if (!target || target.closest("[data-silent]")) return;
      // champs de saisie et curseurs : on y écrit, on n'y « appuie » pas
      if (e.target instanceof Element && e.target.closest('textarea, input:not([type="checkbox"]):not([type="radio"])')) return;
      if ((target as HTMLButtonElement).disabled) return;
      // élément indisponible mais cliquable : un petit « non » grave plutôt que rien
      if (target.getAttribute("aria-disabled") === "true") return void this.play("denied");
      const at = performance.now();
      // après tous les gestionnaires du clic : ceux qui ont leur propre son ont déjà joué
      window.setTimeout(() => {
        if (this.lastAny < at) this.play("tap");
      }, 0);
    };
    window.addEventListener("click", onClick, true);
    return () => window.removeEventListener("click", onClick, true);
  }
}

const CLICKABLE = 'button, a[href], summary, select, input[type="checkbox"], input[type="radio"], [role="button"], [role="tab"], [role="radio"], [role="switch"], [role="checkbox"], [role="menuitem"], [role="option"], [data-focusable]';

export const sound = new SoundManager();
