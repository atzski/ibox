import { EASE as EASES, SPRING, TWEEN } from "@/motion/tokens";
import { createContext, memo, useCallback, useContext, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from "react";
import { animate, AnimatePresence, motion, useAnimationFrame, useIsPresent, useMotionValue, useSpring, useTransform } from "motion/react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { DEFAULT_POSITION, FADE_MAX_S, cardAlbum, compactSize, formatTime, loadPlaylist, lyricsLineAt, lyricsProgress, lyricsSynced, music, parseFade, parseLaunches, placeCard, positionAt, positionOf, pushLaunch, radioOf, seekBy, setTransitionFade, stepFade, transitionFade, upNext, type Album, type AlbumPage, type Artist, type ArtistCard, type ArtistPage, type ArtistRef, type FadeSettings, type Launch, type Lyrics, type MusicAction, type MusicState, type Playlist, type QueueItem, type Track } from "@/services/musicBox";
import { sound } from "@/services/sound";
import { Icon, type IconName } from "@/components/ui/Icon";
import { Switch } from "@/components/ui/Switch";
import { PadKeyboard } from "@/components/shell/PadKeyboard";
import { input } from "@/input/InputController";
import { useBack } from "@/input/useInput";
import { useSettings } from "@/services/settings";
import { Logo } from "./Logo";
import { confirmPlayback, playbackCommands, type PageToken, type PlaybackTarget, type PlaylistChoice } from "@/services/musicBox";

const MINI_W = 380;
/** Mode réduit : une barre fine, de taille fixe (la carte s'y anime d'un seul geste). */
const COMPACT_W = 340;
const COMPACT_H = 76;
const BIG_W = 520;
const BIG_H_MAX = 780;
const RECENT_KEY = "ibox.music.recent";
const LAUNCHES_KEY = "ibox.music.launches";
const FADE_KEY = "ibox.music.fade";
/** Suite automatique : « 0 » quand elle est coupée (activée par défaut). */
const AUTOPLAY_KEY = "ibox.music.autoplay";
/** « Titres aimés » : la liste que tout compte YouTube Music possède. */
const LIKED_ID = "LM";
const EASE = EASES.out;

/** Animations réduites (réglage d'iBox) : tout devient instantané ou presque. */
const reduced = () => document.documentElement.dataset.motion === "reduced";
/** Ressort de la carte : net, sans rebond (position et taille bougent ensemble). */
const CARD_SPRING = SPRING.smooth;

type Tab = "lists" | "queue" | "lyrics" | "search";
type View = Tab | "mini" | "save";
const ORDER: View[] = ["mini", "lists", "queue", "lyrics", "search"];
const TABS: { value: Tab; label: string; tone: string }[] = [
  { value: "lists", label: "Playlists", tone: "tone-purple" },
  { value: "queue", label: "À suivre", tone: "tone-green" },
  { value: "lyrics", label: "Paroles", tone: "tone-blue" },
  { value: "search", label: "Rechercher", tone: "tone-orange" },
];
/** Vues qui ne valent que pour un titre de YouTube Music en cours. */
const NEEDS_TRACK: View[] = ["queue", "lyrics"];
type SearchKind = "songs" | "videos" | "artists" | "albums";

/** Playlists gardées d'une ouverture du panneau à l'autre. */
let cachedPlaylists: Playlist[] | null = null;
/** Titres des playlists déjà ouvertes : affichés aussitôt, puis relus en arrière-plan. */
const cachedTracks = new Map<string, Track[]>();
/** Lecture en cours par playlist (une seule à la fois, partagée avec le préchargement). */
const loadingTracks = new Map<string, Promise<Track[]>>();

function fetchTracks(id: string, onTracks?: (tracks: Track[]) => void): Promise<Track[]> {
  const running = loadingTracks.get(id);
  if (running) {
    if (onTracks) void running.then(onTracks, () => undefined);
    return running;
  }
  const p = loadPlaylist(id, (tracks) => {
    if (loadingTracks.get(id) === p) {
      cachedTracks.set(id, tracks);
      onTracks?.(tracks);
    }
  }).finally(() => {
    if (loadingTracks.get(id) === p) loadingTracks.delete(id);
  });
  loadingTracks.set(id, p);
  return p;
}

/**
 * Paroles déjà lues, par titre. `null` : YouTube Music n'en a pas ; « old » : le plugin
 * installé est trop ancien pour les demander ; « error » : la demande a échoué.
 */
type LyricsEntry = Lyrics | null | "old" | "error";
const cachedLyrics = new Map<string, LyricsEntry>();

function readLaunches(): Launch[] {
  try {
    return parseLaunches(localStorage.getItem(LAUNCHES_KEY));
  } catch {
    return [];
  }
}
function saveLaunch(launch: Launch): void {
  try {
    localStorage.setItem(LAUNCHES_KEY, JSON.stringify(pushLaunch(readLaunches(), launch)));
  } catch {
    /* stockage indisponible : le démarrage rapide ne proposera que les titres aimés */
  }
}

function readFade(): FadeSettings {
  try {
    return parseFade(localStorage.getItem(FADE_KEY));
  } catch {
    return parseFade(null);
  }
}
function readAutoplay(): boolean {
  try {
    return localStorage.getItem(AUTOPLAY_KEY) !== "0";
  } catch {
    return true;
  }
}
function saveAutoplay(on: boolean): void {
  try {
    if (on) localStorage.removeItem(AUTOPLAY_KEY);
    else localStorage.setItem(AUTOPLAY_KEY, "0");
  } catch {
    /* stockage indisponible : le choix vaut jusqu'à la fermeture d'iBox */
  }
}
function saveFade(fade: FadeSettings): void {
  try {
    localStorage.setItem(FADE_KEY, JSON.stringify(fade));
  } catch {
    /* stockage indisponible : le réglage vaut jusqu'à la fermeture d'iBox */
  }
}

/** Ce qu'il faut retenir d'une playlist lancée pour la reproposer. */
const launchOf = (list: Playlist): Launch => ({ playlistId: list.playlistId, title: list.title, subtitle: list.subtitle, thumbnail: list.thumbnail });

function readRecent(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string").slice(0, 6) : [];
  } catch {
    return [];
  }
}
function saveRecent(q: string): string[] {
  const list = [q, ...readRecent().filter((x) => x.toLowerCase() !== q.toLowerCase())].slice(0, 6);
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(list));
  } catch {
    /* stockage indisponible : l'historique n'est pas gardé */
  }
  return list;
}

/**
 * Music in the Box : mini-lecteur par-dessus le jeu, dans le style de l'overlay de capture
 * d'iBox. La fenêtre couvre tout un écran ; la carte s'y place selon le réglage (Paramètres ›
 * Plugins) ou en la faisant glisser par le haut, y compris vers un autre écran. Elle
 * s'agrandit pour les playlists, la file « À suivre » et la recherche, sans quitter sa place.
 * Navigation : celle d'iBox (InputController), alimentée par la manette lue en natif.
 */
export function MusicWindow() {
  const [state, setState] = useState<MusicState | null>(null);
  const [open, setOpen] = useState(true);
  const [view, setView] = useState<View>("mini");
  const [error, setError] = useState<string | null>(null);
  const [saveTrack, setSaveTrack] = useState<MusicState["now"]>(null);
  const [savedPlaylist, setSavedPlaylist] = useState<PlaylistChoice | null>(null);
  const focusSave = useRef(false);
  const [launching, setLaunching] = useState(false);
  const launchSequence = useRef(0);
  const [sendPlayback] = useState(playbackCommands);
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [playlists, setPlaylists] = useState<Playlist[] | null>(cachedPlaylists);
  const [listsError, setListsError] = useState<string | null>(null);
  const [detail, setDetail] = useState<ListView | null>(null);
  const [search, setSearch] = useState<SearchState>({ query: "", kind: "songs", songs: null, videos: null, artists: null, albums: null, loading: false });
  const [artist, setArtist] = useState<ArtistView | null>(null);
  const [album, setAlbum] = useState<AlbumView | null>(null);
  /** Paroles du titre affiché dans la vue Paroles (`entry` absent : en cours de lecture). */
  const [lyrics, setLyrics] = useState<{ id: string; entry?: LyricsEntry } | null>(null);
  const [launches, setLaunches] = useState<Launch[]>(readLaunches);
  /** Fondus entre les titres ; `fadeOld` : le plugin installé est trop ancien pour les faire. */
  const [fade, setFade] = useState<FadeSettings>(readFade);
  const [fadeOld, setFadeOld] = useState(false);
  /** Suite automatique ; `autoplayOld` : le plugin installé ne la connaît pas (réglage caché). */
  const [autoplay, setAutoplay] = useState(readAutoplay);
  const [autoplayOld, setAutoplayOld] = useState(false);
  const [queueOld, setQueueOld] = useState(false);
  const [screen, setScreen] = useState({ w: window.innerWidth, h: window.innerHeight });
  const [miniH, setMiniH] = useState(520);
  const [moving, setMoving] = useState<{ left: number; top: number } | null>(null);
  /** Sens de la dernière navigation (1 : on avance, -1 : on revient) : oriente les fondus. */
  const [dir, setDir] = useState<1 | -1>(1);
  const volumeInFlight = useRef(false);
  const queuedVolume = useRef<number | undefined>(undefined);
  const card = useRef<HTMLElement>(null);
  // historique du panneau : chaque fiche ouverte (playlist, artiste, album) retient l'écran d'où
  // l'on vient, avec son défilement et l'élément choisi ; Retour (bouton, B, Échap) y revient d'un
  // cran. Changer d'onglet ou lancer un titre repart de zéro.
  const history = useRef<Snapshot[]>([]);
  const here = useRef<Screen>({ view, detail, artist, album });
  useLayoutEffect(() => {
    here.current = { view, detail, artist, album };
  });
  /** Écran rendu par Retour : son défilement et sa sélection sont remis une fois affiché. */
  const restoring = useRef<Snapshot | null>(null);
  const contentBox = useRef<HTMLDivElement>(null);
  const position = useSettings((s) => s.musicPosition ?? DEFAULT_POSITION);
  const setSetting = useSettings((s) => s.set);
  const stayOpen = useSettings((s) => s.musicStayOpen === true);
  // mode réduit : retenu d'une ouverture à l'autre ; il ne vaut que pour le mini-lecteur
  const compactSetting = useSettings((s) => s.musicCompact === true);
  const compact = compactSetting && view === "mini";
  const setCompact = useCallback(
    (on: boolean) => {
      sound.play("toggle");
      setSetting("musicCompact", on);
    },
    [setSetting],
  );
  /** La carte vient d'être déplacée : le clic qui termine le geste n'agrandit pas la barre. */
  const dragged = useRef(false);

  // comme l'overlay de capture : thème clair (où « white » est vraiment blanc) sur un voile sombre
  useEffect(() => {
    document.documentElement.dataset.theme = "light";
    return input.attachKeyboard();
  }, []);

  useEffect(() => {
    const onResize = () => setScreen({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    void music.state().then(setState).catch(() => undefined);
    const offs = [
      listen<MusicState>("music://state", (e) => setState(e.payload)),
      listen("music://open", () => {
        setError(null);
        setSavedPlaylist(null);
        setSaveTrack(null);
        focusSave.current = false;
        setView("mini");
        history.current = [];
        setDetail(null);
        setArtist(null);
        // sans cela, la fiche d'album quittée à la fermeture revenait à la place de la recherche
        setAlbum(null);
        setLaunches(readLaunches());
        setOpen(true);
        sound.play("open");
      }),
      listen("music://close-request", () => setOpen(false)),
    ];
    return () => offs.forEach((o) => void o.then((f) => f()));
  }, []);

  useEffect(() => {
    if (!savedPlaylist) return;
    const timer = window.setTimeout(() => setSavedPlaylist(null), 4200);
    return () => window.clearTimeout(timer);
  }, [savedPlaylist]);

  const n = state?.now ?? null;
  const youtube = n?.source === "youtube";
  const hasTrack = !!n;

  // position à l'instant présent, lue à chaque image par les barres (aucun re-rendu)
  const stateRef = useRef(state);
  stateRef.current = state;
  const live = useCallback(() => positionAt(stateRef.current, Date.now()), []);

  // file « À suivre » : relue à chaque changement de titre
  useEffect(() => {
    if (!youtube || !n?.id) return setQueue([]);
    let alive = true;
    void music.queue().then((q) => alive && setQueue(q)).catch(() => alive && setQueue([]));
    return () => {
      alive = false;
    };
  }, [youtube, n?.id]);

  // fondus entre les titres : réglés ici, faits par le pont (qui les garde pour continuer
  // panneau fermé) ; renvoyés dès qu'un titre YouTube Music joue, à chaque changement de réglage
  // et de titre.
  const fadeTrack = youtube ? (n?.id ?? null) : null;
  useEffect(() => {
    if (!fadeTrack) return;
    let alive = true;
    music.fade(fade).then(
      () => alive && setFadeOld(false),
      (e) => alive && e === "commande-inconnue" && setFadeOld(true),
    );
    return () => {
      alive = false;
    };
  }, [fadeTrack, fade]);
  // suite automatique : le choix est renvoyé au pont (qui le garde) à chaque titre et à chaque changement
  useEffect(() => {
    if (!fadeTrack) return;
    let alive = true;
    music.autoplay(autoplay).then(
      () => alive && setAutoplayOld(false),
      (e) => alive && e === "commande-inconnue" && setAutoplayOld(true),
    );
    return () => {
      alive = false;
    };
  }, [fadeTrack, autoplay]);
  const changeAutoplay = useCallback((on: boolean) => {
    setAutoplay(on);
    saveAutoplay(on);
    // la file affichée change : la suite y apparaît ou en disparaît
    window.setTimeout(() => void music.queue().then(setQueue).catch(() => undefined), 300);
  }, []);
  const changeFade = useCallback((next: FadeSettings) => {
    setFade(next);
    saveFade(next);
  }, []);

  // paroles : lues quand la vue est ouverte, à chaque nouveau titre ; gardées par titre
  const lyricsFor = view === "lyrics" && youtube && n?.id ? n.id : null;
  useEffect(() => {
    if (!lyricsFor) return;
    const id = lyricsFor;
    if (cachedLyrics.has(id)) return setLyrics({ id, entry: cachedLyrics.get(id) });
    setLyrics({ id });
    let alive = true;
    music.lyrics(id).then(
      (found) => {
        cachedLyrics.set(id, found);
        if (alive) setLyrics({ id, entry: found });
      },
      (e) => {
        // un pont plus ancien (plugin 1.0.2) ne connaît pas la commande : on le dit, sans réessayer
        const entry: LyricsEntry = e === "commande-inconnue" ? "old" : "error";
        if (entry === "old") cachedLyrics.set(id, entry);
        if (alive) setLyrics({ id, entry });
      },
    );
    return () => {
      alive = false;
    };
  }, [lyricsFor]);

  const lyricsReady = view === "lyrics" && !!lyricsFor && lyrics?.id === lyricsFor && lyrics.entry !== undefined;

  // un message d'erreur ne reste pas affiché indéfiniment
  useEffect(() => {
    if (!error) return;
    const t = window.setTimeout(() => setError(null), 4500);
    return () => window.clearTimeout(t);
  }, [error]);

  // playlists : chargées à la première ouverture de la vue
  useEffect(() => {
    if (view !== "lists" || playlists || !state?.youtube) return;
    setListsError(null);
    music
      .playlists()
      .then((p) => {
        cachedPlaylists = p;
        setPlaylists(p);
        // « Titres aimés » : la plus ouverte, préparée pendant qu'on regarde la liste
        const liked = p.find((l) => l.id === "LM" || l.id === "VLLM");
        if (liked && !cachedTracks.has(liked.id)) void fetchTracks(liked.id).catch(() => undefined);
      })
      .catch((e) => setListsError(e === "non-connecte" ? "Connectez YouTube Music pour retrouver vos playlists." : "Playlists indisponibles pour le moment."));
  }, [view, playlists, state?.youtube]);

  // hauteur réelle du mini-lecteur (la carte s'y anime) : mesurée dès qu'il apparaît
  const miniObserver = useRef<ResizeObserver | null>(null);
  const measureMini = useCallback((el: HTMLDivElement | null) => {
    miniObserver.current?.disconnect();
    miniObserver.current = null;
    if (!el) return;
    const ro = new ResizeObserver(() => setMiniH(el.offsetHeight));
    ro.observe(el);
    miniObserver.current = ro;
    setMiniH(el.offsetHeight);
  }, []);
  useEffect(() => () => miniObserver.current?.disconnect(), []);

  const close = useCallback(() => {
    sound.play("back");
    setOpen(false);
  }, []);

  // par défaut, revenir au jeu (Alt+Tab, clic dans une autre fenêtre) referme le lecteur ;
  // « Rester affiché pendant le jeu » le laisse à l'écran
  useEffect(() => {
    if (stayOpen) return;
    const onBlur = () => setOpen(false);
    window.addEventListener("blur", onBlur);
    return () => window.removeEventListener("blur", onBlur);
  }, [stayOpen]);

  // « Rester affiché » : B ou Échap au premier niveau rend la main au jeu sans fermer
  const release = useCallback(() => {
    sound.play("back");
    void invoke("music_release").catch(() => undefined);
  }, []);

  const go = useCallback((v: View) => {
    setView((from) => {
      setDir(ORDER.indexOf(v) >= ORDER.indexOf(from) ? 1 : -1);
      return v;
    });
    history.current = [];
    setDetail(null);
    setArtist(null);
    setAlbum(null);
  }, []);

  const openPlaylistPicker = (track: NonNullable<MusicState["now"]>) => {
    setError(null);
    setSavedPlaylist(null);
    setSaveTrack(track);
    setDir(1);
    setView("save");
  };

  /** Garde l'écran affiché dans l'historique, juste avant d'ouvrir une fiche par-dessus. */
  const remember = useCallback(() => {
    const at = here.current;
    const key = screenKey(at);
    const pane = at.view === "mini" ? null : contentBox.current?.querySelector<HTMLElement>(`[data-content="${CSS.escape(key)}"]`);
    const items = pane ? input.focusables().filter((e) => pane.contains(e)) : [];
    // nom d'artiste dans une ligne : c'est la ligne qu'on retrouvera sélectionnée
    const row = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>("[data-focusable]:not([data-nav-inner])") ?? null;
    const scroll = pane?.querySelector<HTMLElement>("[data-music-scroll]")?.scrollTop ?? 0;
    history.current = [...history.current.slice(-(HISTORY_MAX - 1)), { ...at, key, scroll, focus: row ? items.indexOf(row) : -1 }];
  }, []);

  /** Un cran en arrière : l'écran précédent, sinon le mini-lecteur. Faux s'il n'y a plus rien. */
  const stepBack = useCallback((): boolean => {
    if (here.current.view === "save") {
      focusSave.current = true;
      setDir(-1);
      setView("mini");
      return true;
    }
    const prev = history.current.pop();
    if (prev) {
      setDir(-1);
      restoring.current = prev;
      setView(prev.view);
      setDetail(prev.detail);
      setArtist(prev.artist);
      setAlbum(prev.album);
      return true;
    }
    if (here.current.view !== "mini") {
      go("mini");
      return true;
    }
    return false;
  }, [go]);

  /** Écran revenu : même défilement, même élément sélectionné (dès que son contenu est affiché). */
  const restore = useCallback((at: Snapshot, tries = 40) => {
    const pane = at.view === "mini" ? null : contentBox.current?.querySelector<HTMLElement>(`[data-content="${CSS.escape(at.key)}"]`);
    if (at.view !== "mini" && !pane) {
      if (tries > 0) requestAnimationFrame(() => restore(at, tries - 1));
      else input.focusInitial();
      return;
    }
    const scroller = pane?.querySelector<HTMLElement>("[data-music-scroll]");
    if (scroller && tries > 0 && at.scroll > scroller.scrollHeight - scroller.clientHeight + 1 && pane?.querySelector("[data-playlist-loading]")) {
      requestAnimationFrame(() => restore(at, tries - 1));
      return;
    }
    if (scroller) scroller.scrollTop = at.scroll;
    const el = pane && at.focus >= 0 ? input.focusables().filter((e) => pane.contains(e))[at.focus] : undefined;
    if (el) input.focus(el, { instant: true });
    else input.focusInitial();
  }, []);

  // focus initial de chaque vue (anneau d'iBox), une fois la vue affichée
  useEffect(() => {
    if (!open) return;
    const t = window.setTimeout(() => {
      const back = restoring.current;
      restoring.current = null;
      const save = focusSave.current && view === "mini" ? card.current?.querySelector<HTMLElement>("[data-music-save]") : null;
      focusSave.current = false;
      if (save) input.focus(save, { instant: true });
      else if (back) restore(back);
      else input.focusInitial();
    }, 260);
    return () => window.clearTimeout(t);
    // les paroles arrivent après la vue : le focus se pose sur elles dès qu'elles sont là ;
    // de même quand le lecteur laisse la place au démarrage rapide (plus rien ne joue), ou l'inverse
  }, [view, compact, detail?.list.id, artist?.id, album?.id, open, lyricsReady, hasTrack, restore]);

  // Retour : écran précédent (historique) → mini-lecteur → fermeture (ou retour au jeu)
  // (enregistré une fois : le réglage d'un fondu, ouvert ensuite, garde son Retour)
  useBack(() => {
    if (stepBack()) return true;
    if (stayOpen) release();
    else close();
    return "quiet";
  });
  const act = useCallback(async (action: MusicAction, value?: number) => {
    if (action === "volume") {
      queuedVolume.current = value;
      if (volumeInFlight.current) return;
      volumeInFlight.current = true;
      try {
        while (queuedVolume.current !== undefined) {
          const next = queuedVolume.current;
          queuedVolume.current = undefined;
          await music.sendControl(action, next);
        }
      } catch {
        queuedVolume.current = undefined;
        setError("Réglage du volume impossible.");
      } finally {
        volumeInFlight.current = false;
      }
      return;
    }
    if (action === "play" || action === "pause" || action === "toggle" || action === "next" || action === "prev") {
      launchSequence.current++;
      setLaunching(false);
    }
    const revision = launchSequence.current;
    setError(null);
    try {
      await sendPlayback(() => music.sendControl(action, value));
    } catch {
      if (revision === launchSequence.current) setError("Commande indisponible. Réessayez.");
    }
  }, [sendPlayback]);

  // LB / RB : vue précédente / suivante ; en mode réduit, titre précédent / suivant
  useEffect(
    () =>
      input.onTab((d) => {
        if (view === "save") return "quiet";
        if (compact) {
          if (!n) return "quiet";
          sound.play("select");
          void act(d < 0 ? "prev" : "next");
          return;
        }
        let i = ORDER.indexOf(view) + d;
        // sans titre YouTube Music en cours, « À suivre » et « Paroles » n'ont rien à montrer : on les saute
        while (i > 0 && i < ORDER.length && NEEDS_TRACK.includes(ORDER[i]) && !youtube) i += d;
        if (i < 0 || i >= ORDER.length || (i > 0 && !state?.youtube)) return "quiet";
        go(ORDER[i]);
      }),
    [act, compact, go, n, state?.youtube, view, youtube],
  );

  const play = useCallback(async (item: PlaybackTarget, memo?: Launch) => {
    const id = ++launchSequence.current;
    const active = () => id === launchSequence.current;
    sound.play("select");
    setError(null);
    setLaunching(true);
    try {
      await sendPlayback(() => music.play(item));
      if (!active()) return;
      await confirmPlayback(item, active);
      if (!active()) return;
      // une playlist ou un album lancé sera proposé la prochaine fois que rien ne joue
      if (memo) {
        saveLaunch(memo);
        setLaunches(readLaunches());
      }
      // retour au mini-lecteur : le titre lancé s'y affiche
      history.current = [];
      setDir(-1);
      setView("mini");
      setDetail(null);
      setArtist(null);
      setAlbum(null);
    } catch {
      if (active()) setError("YouTube Music n’a pas démarré la lecture. Réessayez.");
    } finally {
      if (active()) setLaunching(false);
    }
  }, [sendPlayback]);
  // titre de la file du lecteur : on y saute, la file (et ce qu'on y a ajouté) reste
  const playInQueue = useCallback(async (q: { queueIndex: number; videoId: string }) => {
    const id = ++launchSequence.current;
    setLaunching(true);
    sound.play("select");
    setError(null);
    try {
      await sendPlayback(() => music.queuePlay(q));
      if (id !== launchSequence.current) return;
      await confirmPlayback({ videoId: q.videoId }, () => id === launchSequence.current);
      if (id !== launchSequence.current) return;
      history.current = [];
      setDir(-1);
      setView("mini");
    } catch (error) {
      if (id !== launchSequence.current) return;
      if (error === "file-modifiee") {
        setError("La file a changé. Choisissez de nouveau un titre.");
        void music.queue().then((items) => {
          if (id === launchSequence.current) setQueue(items);
        }).catch(() => undefined);
      } else setError("Lecture impossible.");
    } finally {
      if (id === launchSequence.current) setLaunching(false);
    }
  }, [sendPlayback]);

  const openList = useCallback((list: Playlist) => {
    remember();
    setDir(1);
    // déjà ouverte : affichée tout de suite, puis relue (titres aimés ou retirés entre-temps)
    const cached = cachedTracks.get(list.id) ?? null;
    setDetail({ list, tracks: cached });
    const show = (tracks: Track[]) => setDetail((d) => (d?.list.id === list.id && d.tracks !== tracks ? { list, tracks } : d));
    fetchTracks(list.id, cached ? undefined : show).then(show, () => {
      setDetail((d) => (d?.list.id === list.id && d.tracks === null ? { list, tracks: [] } : d));
    });
  }, [remember]);

  /** Fiche d'artiste ; Retour ramène à l'écran d'où on l'a ouverte. */
  const openArtist = useCallback((a: Artist) => {
    const at = here.current;
    // déjà affichée : rien à empiler
    if (at.view === "search" && at.artist?.id === a.id && !at.album) return;
    remember();
    setDir(1);
    setArtist({ id: a.id, preview: a, page: null, songs: null });
    const mine = (x: ArtistView | null) => x?.id === a.id;
    music
      .artist(a.id)
      .then((page) => {
        setArtist((x) => (mine(x) ? { ...x!, page } : x));
        // tous ses titres (« Tout afficher » de YouTube Music), page par page
        if (page.songsId) {
          void loadPlaylist(page.songsId, (songs) => setArtist((x) => (mine(x) ? { ...x!, songs } : x)), () => true).catch(() => undefined);
        }
      })
      .catch(() => setArtist((x) => (mine(x) ? { ...x!, page: { name: a.name, thumbnail: a.thumbnail, tracks: [] } } : x)));
  }, [remember]);

  const openAlbum = useCallback((a: Album) => {
    remember();
    setDir(1);
    setAlbum({ id: a.id, preview: a, page: null });
    music
      .album(a.id)
      .then((page) => setAlbum((x) => (x?.id === a.id ? { ...x, page } : x)))
      .catch(() => setAlbum((x) => (x?.id === a.id ? { ...x, page: { title: a.title, artist: a.artist, year: a.year, thumbnail: a.thumbnail, playlistId: null, tracks: [] } } : x)));
  }, [remember]);

  // recherche pendant la frappe, après une courte pause ; titres, artistes et albums en parallèle
  const searchSeq = useRef(0);
  const runSearch = useCallback((q: string) => {
    const text = q.trim();
    const id = ++searchSeq.current;
    if (!text) return setSearch((s) => ({ ...s, songs: null, videos: null, artists: null, albums: null, loading: false }));
    setSearch((s) => ({ ...s, loading: true }));
    void Promise.allSettled([
      music.search(text),
      music.searchVideos(text),
      music.searchArtists(text),
      music.searchAlbums(text),
    ]).then(([songResult, videoResult, artistResult, albumResult]) => {
      if (id !== searchSeq.current) return;
      const songs = songResult.status === "fulfilled" ? songResult.value : [];
      const videos = videoResult.status === "fulfilled" ? videoResult.value : [];
      const artists = artistResult.status === "fulfilled" ? artistResult.value : [];
      const albums = albumResult.status === "fulfilled" ? albumResult.value : [];
      const failed = { songs: songResult, videos: videoResult, artists: artistResult, albums: albumResult };
      // aucun titre officiel (son de fan, extrait de jeu, remix…) : on montre aussitôt les vidéos
      setSearch((s) => ({
        ...s, songs, videos, artists, albums, failed, loading: false,
        kind: s.kind === "songs" && songResult.status === "fulfilled" && !songs.length && videos.length ? "videos" : s.kind,
      }));
    });
  }, []);
  useEffect(() => {
    const t = window.setTimeout(() => runSearch(search.query), 350);
    return () => window.clearTimeout(t);
  }, [search.query, runSearch]);

  // manette (lue en natif) → mêmes actions que dans iBox
  useEffect(() => {
    const off = listen<string>("music://pad", (e) => {
      document.documentElement.dataset.input = "keyboard";
      const a = e.payload;
      const el = document.activeElement as HTMLElement | null;
      if (a === "ok" && el instanceof HTMLInputElement && el.type !== "range") {
        window.dispatchEvent(new CustomEvent("ibox:pad-keyboard", { detail: el }));
        return;
      }
      // éléments réglables (volume, position) : gauche / droite les règlent ; les paroles
      // défilent avec haut / bas (et rendent la main arrivées au bout)
      const capture = el?.closest<HTMLElement>("[data-nav-capture]")?.dataset.navCapture ?? "";
      if ((a === "left" || a === "right") && capture.includes("x")) {
        el?.dispatchEvent(new KeyboardEvent("keydown", { key: a === "left" ? "ArrowLeft" : "ArrowRight", bubbles: true }));
        return;
      }
      if ((a === "up" || a === "down") && capture.includes("y")) {
        el?.dispatchEvent(new KeyboardEvent("keydown", { key: a === "up" ? "ArrowUp" : "ArrowDown", bubbles: true }));
        return;
      }
      if (a === "x") {
        if (n) void act("toggle");
        return;
      }
      // Menu (Start) : mode réduit ⇄ mini-lecteur
      if (a === "start") {
        if (view === "mini") setCompact(!compact);
        return;
      }
      if (a === "y") {
        if (view === "mini" && youtube) void act("like");
        else if (detail) void play({ playlistId: detail.list.playlistId }, launchOf(detail.list));
        return;
      }
      const map: Record<string, Parameters<typeof input.dispatch>[0]> = { up: "up", down: "down", left: "left", right: "right", ok: "confirm", back: "back", lb: "tabPrev", rb: "tabNext" };
      if (map[a]) input.dispatch(map[a]);
    });
    return () => void off.then((f) => f());
  }, [act, compact, detail, n, play, setCompact, view, youtube]);

  // clavier : les mêmes gestes qu'à la manette (X : lecture / pause, F : j'aime ou lire la
  // playlist), plus Espace, comme dans tout lecteur
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey || !e.isTrusted) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA")) return;
      const key = e.key.toLowerCase();
      if (key === "x" || (key === " " && !(el instanceof HTMLButtonElement))) {
        if (!n) return;
        e.preventDefault();
        void act("toggle");
      } else if (key === "f") {
        if (view === "mini" && youtube) void act("like");
        else if (detail) void play({ playlistId: detail.list.playlistId }, launchOf(detail.list));
        else return;
        e.preventDefault();
      } else if (key === "r" && view === "mini") {
        // R : mode réduit ⇄ mini-lecteur (comme Menu à la manette)
        e.preventDefault();
        setCompact(!compact);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [act, compact, detail, n, play, setCompact, view, youtube]);

  const tint = useDominantColor(n?.artwork ?? null);
  const expanded = view !== "mini";
  // la barre réduite suit la police racine (qui grandit avec la largeur de l'écran)
  const small = useMemo(() => compactSize(parseFloat(getComputedStyle(document.documentElement).fontSize), COMPACT_W, COMPACT_H), [screen.w]);
  const W = view === "save" ? Math.min(BIG_W, screen.w - 24) : expanded ? BIG_W : compact ? small.w : MINI_W;
  const H = expanded ? Math.min(view === "save" ? 640 : BIG_H_MAX, screen.h - 48) : compact ? small.h : miniH;
  const place = moving ?? placeCard(position, W, H, screen.w, screen.h);

  // déplacer la carte par le haut ; vers un autre écran, la fenêtre suit la souris
  const startMove = (e: ReactPointerEvent<HTMLElement>) => {
    if ((e.target as HTMLElement).closest("button, input, [role=tab], [role=slider]")) return;
    const box = card.current?.getBoundingClientRect();
    if (!box) return;
    const grab = { x: e.clientX - box.left, y: e.clientY - box.top };
    const target = e.currentTarget;
    target.setPointerCapture(e.pointerId);
    let moved = false;
    let following = false;
    dragged.current = false;
    const start = { x: e.clientX, y: e.clientY };
    const onMove = (ev: PointerEvent) => {
      // quelques pixels de tolérance : un simple clic n'est pas un déplacement
      if (!moved && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 4) return;
      moved = true;
      dragged.current = true;
      const W0 = window.innerWidth, H0 = window.innerHeight;
      // la souris sort de l'écran : la fenêtre du lecteur passe sur l'écran voisin
      if (!following && (ev.clientX < 1 || ev.clientY < 1 || ev.clientX > W0 - 2 || ev.clientY > H0 - 2)) {
        following = true;
        void invoke<string | null>("music_follow_cursor")
          .then((name) => name && setSetting("musicMonitor", name))
          .finally(() => window.setTimeout(() => (following = false), 150));
      }
      setMoving({ left: Math.max(0, Math.min(W0 - W, ev.clientX - grab.x)), top: Math.max(0, Math.min(H0 - H, ev.clientY - grab.y)) });
    };
    const onUp = (ev: PointerEvent) => {
      target.removeEventListener("pointermove", onMove);
      target.removeEventListener("pointerup", onUp);
      if (moved) {
        const W0 = window.innerWidth, H0 = window.innerHeight;
        setSetting("musicPosition", positionOf(ev.clientX - grab.x, ev.clientY - grab.y, W, H, W0, H0));
      }
      setMoving(null);
    };
    target.addEventListener("pointermove", onMove);
    target.addEventListener("pointerup", onUp);
  };

  // nom d'artiste cliqué n'importe où (lecteur, listes) : sa fiche s'ouvre dans le panneau, et
  // Retour ramène à la vue d'où l'on vient
  const showArtist = useCallback(
    (a: ArtistRef) => {
      if (!a.id) return;
      if (compactSetting) setSetting("musicCompact", false);
      openArtist({ id: a.id, name: a.name, subtitle: "", thumbnail: null });
      setAlbum(null);
      setView("search");
    },
    [compactSetting, openArtist, setSetting],
  );
  // artistes du titre en cours : ceux que la file donne pour lui (YouTube Music seulement)
  const nowArtists = useMemo(() => (youtube && n ? queue.find((q) => q.videoId === n.id)?.artists : undefined), [queue, youtube, n?.id]);
  // ajout à la file : la file affichée est relue aussitôt après ; un pont trop ancien ne sait pas
  // le faire (les boutons disparaissent et le panneau dit quoi mettre à jour)
  const enqueue = useCallback(async (videoId: string) => {
    setError(null);
    try {
      await music.enqueue(videoId);
      window.setTimeout(() => void music.queue().then(setQueue).catch(() => undefined), 700);
      return true;
    } catch (e) {
      if (e === "commande-inconnue") {
        setQueueOld(true);
        setError("Mettez à jour le plugin Music in the Box (Paramètres › Plugins) pour ajouter des titres à la file.");
      } else setError("Ajout à la file impossible.");
      return false;
    }
  }, []);

  // clé et sens du contenu (pour des fondus orientés)
  const contentKey = view === "mini" ? (compact ? "compact" : "mini") : screenKey({ view, detail, artist, album });

  return (
    <ArtistOpen.Provider value={state?.youtube ? showArtist : null}>
    <NowArtists.Provider value={nowArtists}>
    <QueueAdd.Provider value={state?.youtube && !queueOld ? enqueue : null}>
    <div
      data-nav-root
      data-nav-main
      className="fixed inset-0 overflow-hidden text-white select-none"
      // un clic à côté de la carte rend la main au jeu
      onPointerDown={(e) => !stayOpen && e.target === e.currentTarget && close()}
    >
      <AnimatePresence onExitComplete={() => void music.close()}>
        {open && (
          <motion.section
            key="card"
            ref={card}
            aria-label="Music in the Box"
            initial={{ opacity: 0, scale: 0.94, y: -20, left: place.left, top: place.top, width: W, height: H, borderRadius: compact ? 24 : 32 }}
            animate={{ opacity: 1, scale: 1, y: 0, left: place.left, top: place.top, width: W, height: H, borderRadius: compact ? 24 : 32 }}
            exit={{ opacity: 0, scale: 0.96, y: -14, transition: { duration: 0.2, ease: EASE } }}
            transition={moving || reduced() ? { duration: 0 } : { ...CARD_SPRING, opacity: { duration: 0.25 } }}
            className="absolute overflow-hidden shadow-[0_30px_80px_-30px_rgba(0,0,0,0.8)] ring-1 ring-white/10 will-change-[width,height,transform]"
          >
            <Glass card={card} tint={tint} />
            <ReportLayout card={card} stayOpen={stayOpen} />
            <AnimatePresence mode="wait" initial={false} custom={dir}>
              {compact ? (
                <Morph key="compact">
                  <CompactBar n={n} tint={tint} live={live} act={act} onExpand={() => setCompact(false)} onMove={startMove} dragged={dragged} />
                </Morph>
              ) : view === "mini" ? (
                <Fade key="mini" dir={dir}>
                  <div ref={measureMini} className="flex flex-col p-5">
                    <Header app={n?.app ?? null} playing={!!n?.playing} onClose={close} onMove={startMove} onCompact={() => setCompact(true)} />
                    {n ? (
                      <Player n={n} tint={tint} live={live} onSeek={(ms) => void act("seek", ms)} act={act} onSave={youtube && state?.youtube ? () => openPlaylistPicker(n) : undefined} />
                    ) : (
                      <Empty youtube={!!state?.youtube} loading={!state} launches={launches} onPlay={(l) => void play({ playlistId: l.playlistId }, l.playlistId === LIKED_ID ? undefined : l)} />
                    )}
                    {state?.youtube && (
                      <div className="mt-4 grid grid-cols-4 gap-2">
                        {TABS.map((t, i) => (
                          <Tile key={t.value} view={t.value} label={t.label} tone={t.tone} index={i} onClick={() => go(t.value)} disabled={NEEDS_TRACK.includes(t.value) && !youtube} />
                        ))}
                      </div>
                    )}
                  </div>
                </Fade>
              ) : (
                <Fade key="big" dir={dir} fill>
                  <div className="flex h-full flex-col p-5">
                    <div data-nav-chrome={view === "save" || undefined} className="-mx-5 -mt-5 cursor-grab px-5 pt-2.5 pb-1 active:cursor-grabbing" onPointerDown={startMove} title="Déplacer">
                      <Grip />
                      <div className="flex items-center gap-2">
                        <RoundButton icon="back" label={history.current.length ? "Retour" : "Revenir au lecteur"} onClick={() => void stepBack()} />
                        <div className="flex flex-1 justify-center">
                          {view === "save" ? (
                            <h2 className="text-center font-display text-[1.14rem] leading-tight font-semibold">Ajouter à une playlist</h2>
                          ) : <IconTabs value={view} onChange={(v) => go(v)} />}
                        </div>
                        <RoundButton icon="x" label="Fermer" onClick={close} />
                      </div>
                    </div>
                    {n && view !== "save" && <NowBar n={n} live={live} onToggle={() => void act("toggle")} />}
                    <div ref={contentBox} className="relative mt-4 flex min-h-0 flex-1 flex-col">
                      <AnimatePresence mode="wait" initial={false} custom={dir}>
                        <Fade key={contentKey} name={contentKey} dir={dir} fill>
                          {view === "save" && saveTrack ? (
                            <PlaylistPicker
                              track={saveTrack}
                              onSaved={(list) => {
                                setSavedPlaylist(list);
                                stepBack();
                              }}
                            />
                          ) : view === "queue" ? (
                            <QueueList
                              items={upNext(queue, 50)}
                              current={n}
                              fade={fade}
                              fadeOld={fadeOld}
                              autoplay={autoplayOld ? null : autoplay}
                              onAutoplay={changeAutoplay}
                              onFade={changeFade}
                              onPlay={(q) => void (q.queueIndex != null ? playInQueue({ queueIndex: q.queueIndex, videoId: q.videoId }) : play({ videoId: q.videoId, playlistId: q.playlistId ?? undefined, index: q.index ?? undefined }))}
                              onRadio={youtube && n ? () => void play({ videoId: n.id, playlistId: radioOf(n.id) }) : undefined}
                            />
                          ) : view === "lyrics" ? (
                            <LyricsView entry={youtube && n && lyrics?.id === n.id ? lyrics.entry : undefined} hasTrack={youtube && !!n} trackKey={n?.id ?? ""} durationMs={n?.durationMs ?? 0} live={live} onSeek={(ms) => void act("seek", ms)} />
                          ) : view === "search" ? (
                            album ? (
                              <AlbumDetail album={album} current={n} onPlay={play} />
                            ) : artist ? (
                              <ArtistDetail
                                artist={artist}
                                current={n}
                                onPlay={(t, list, index) => void play(list ? { videoId: t.videoId, playlistId: list, index } : { videoId: t.videoId })}
                                onRadio={(t) => void play({ videoId: t.videoId, playlistId: radioOf(t.videoId) })}
                                onCard={(c) => {
                                  if (c.kind === "album") openAlbum(cardAlbum(c));
                                  else if (c.kind === "artist") openArtist({ id: c.id, name: c.title, subtitle: c.subtitle, thumbnail: c.thumbnail });
                                  else if (c.kind === "playlist" && c.playlistId) void play({ playlistId: c.playlistId });
                                  else if (c.kind === "video") void play({ videoId: c.id });
                                }}
                              />
                            ) : (
                              <Search
                                search={search}
                                current={n}
                                onQuery={(query) => {
                                  searchSeq.current++;
                                  setSearch((s) => ({ ...s, query }));
                                }}
                                onKind={(kind) => setSearch((s) => ({ ...s, kind }))}
                                onSubmit={() => runSearch(search.query)}
                                onPlay={(t) => void play({ videoId: t.videoId })}
                                onArtist={openArtist}
                                onAlbum={openAlbum}
                              />
                            )
                          ) : detail ? (
                            <PlaylistDetail detail={detail} currentId={youtube ? n?.id : undefined} playing={!!n?.playing} onPlay={play} />
                          ) : listsError ? (
                            <p className="py-10 text-center text-[0.9rem] font-bold text-white/55">{listsError}</p>
                          ) : !playlists ? (
                            <Loading grid />
                          ) : (
                            <Scroll>
                              <div className="grid grid-cols-2 gap-3" data-nav-group="music-lists">
                                {playlists.map((p, i) => (
                                  <Card key={p.id} list={p} index={i} onClick={() => openList(p)} />
                                ))}
                              </div>
                            </Scroll>
                          )}
                        </Fade>
                      </AnimatePresence>
                    </div>
                  </div>
                </Fade>
              )}
            </AnimatePresence>
            <AnimatePresence>
              {(error || launching || savedPlaylist) && (
                <motion.p
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 8 }}
                  className={`pointer-events-none absolute right-5 bottom-5 left-5 rounded-xl px-3 py-2 text-[0.85rem] font-bold backdrop-blur-md ${error ? "bg-[#692923]/95" : "bg-black/75"}`}
                  role="status"
                >
                  {error || (launching ? "Lancement de la lecture…" : savedPlaylist && (
                    <span className="flex items-center gap-2">
                      <Icon name="check" size="1rem" className="shrink-0 text-emerald-300" />
                      <span className="shrink-0">Titre ajouté</span>
                      <span className="min-w-0 truncate text-white/75" data-no-i18n>{savedPlaylist.title}</span>
                    </span>
                  ))}
                </motion.p>
              )}
            </AnimatePresence>
          </motion.section>
        )}
      </AnimatePresence>
      <PadKeyboard />
    </div>
    </QueueAdd.Provider>
    </NowArtists.Provider>
    </ArtistOpen.Provider>
  );
}

// ——— Verre dépoli, position de la carte ———

/** Transmet à iBox la place de la carte (« Rester affiché » : les clics à côté vont au jeu). */
function ReportLayout({ card, stayOpen }: { card: RefObject<HTMLElement | null>; stayOpen: boolean }) {
  const last = useRef("");
  useAnimationFrame(() => {
    const c = card.current;
    const r = c?.getBoundingClientRect();
    const rect = r ? [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)] : null;
    const key = `${stayOpen}|${rect?.join(",") ?? ""}`;
    if (key === last.current) return;
    last.current = key;
    void invoke("music_layout", { stayOpen, card: rect, scale: window.devicePixelRatio || 1 }).catch(() => undefined);
  });
  return null;
}

/**
 * Le jeu derrière la carte, flouté : capture de la zone de l'écran (la fenêtre s'exclut
 * elle-même de la capture), relue quatre fois par seconde et recalée à chaque image sur
 * la position de la carte, qui bouge pendant les animations.
 */
/**
 * Floute la capture (déjà réduite par le natif) une fois, dans un petit canevas. Un flou CSS
 * sur une image plein écran est dessiné en tuiles par Chromium et laisse des raccords
 * (une barre horizontale dans le verre) ; il coûte aussi bien plus à la carte graphique.
 */
async function preBlur(img: HTMLImageElement): Promise<string> {
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canevas indisponible");
  // marge débordante : les bords ne s'assombrissent pas sous le flou
  const m = 16;
  ctx.filter = "blur(7px)";
  ctx.drawImage(img, -m, -m, w + 2 * m, h + 2 * m);
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.85));
  if (!blob) throw new Error("flou impossible");
  return URL.createObjectURL(blob);
}

/** Fondu entre deux images du fond (ms) : le jeu bouge derrière le verre sans à-coups. */
const GLASS_FADE = 450;

function Glass({ card, tint }: { card: RefObject<HTMLElement | null>; tint: string }) {
  const img = useRef<HTMLDivElement>(null);
  // trois couches au plus : chaque nouvelle image apparaît en fondu par-dessus les précédentes
  const [layers, setLayers] = useState<{ src: string; id: number }[]>([]);
  const seq = useRef(0);
  const setSrc = useCallback((src: string) => {
    const id = ++seq.current;
    setLayers((l) => [...l.slice(-2), { src, id }]);
  }, []);

  useEffect(() => {
    let alive = true;
    let current: string | null = null;
    void (async () => {
      while (alive) {
        try {
          const bytes = await invoke<ArrayBuffer>("music_backdrop");
          const raw = URL.createObjectURL(new Blob([bytes], { type: "image/jpeg" }));
          const probe = new Image();
          probe.src = raw;
          await probe.decode().finally(() => URL.revokeObjectURL(raw));
          const next = await preBlur(probe);
          if (!alive) {
            URL.revokeObjectURL(next);
            break;
          }
          setSrc(next);
          const old = current;
          current = next;
          // l'ancienne reste dessous le temps du fondu (et d'une image de plus)
          if (old) window.setTimeout(() => URL.revokeObjectURL(old), GLASS_FADE * 3);
        } catch {
          /* capture impossible : le voile seul reste */
        }
        await new Promise((r) => window.setTimeout(r, 250));
      }
    })();
    return () => {
      alive = false;
    };
  }, [setSrc]);

  useAnimationFrame(() => {
    const c = card.current;
    const i = img.current;
    if (!c || !i) return;
    const r = c.getBoundingClientRect();
    i.style.transform = `translate(${-r.left}px, ${-r.top}px)`;
  });

  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-clip rounded-[inherit]">
      <div ref={img} className="absolute top-0 left-0 h-screen w-screen">
        {layers.map((l, i) => (
          <img
            key={l.id}
            src={l.src}
            alt=""
            data-glass
            className="absolute inset-0 h-full w-full max-w-none"
            style={i > 0 ? { animation: `glass-in ${GLASS_FADE}ms ease-out both` } : undefined}
          />
        ))}
      </div>
      {/* voile de l'overlay de capture d'iBox, allégé, et une touche de la couleur de la pochette :
          une couleur unie (elle s'anime) découpée en halo, un dégradé ne s'animant pas */}
      <div className="absolute inset-0 bg-[rgba(20,24,40,0.64)]" />
      <div
        className="absolute inset-0 opacity-45 transition-[background-color] duration-1000 ease-out"
        style={{ backgroundColor: tint, maskImage: "radial-gradient(120% 70% at 50% 0%, #000, transparent 70%)" }}
      />
      <style>{`@keyframes glass-in { from { opacity: 0 } to { opacity: 1 } }`}</style>
    </div>
  );
}

// ——— Mise en page ———

/** Fondu orienté : on avance → le contenu arrive de la droite ; on revient → de la gauche. */
const fadeVariants = {
  enter: (d: 1 | -1) => (reduced() ? { opacity: 0 } : { opacity: 0, x: 22 * d, scale: 0.985, filter: "blur(4px)" }),
  center: { opacity: 1, x: 0, scale: 1, filter: "blur(0px)", transition: { duration: 0.32, ease: EASE } },
  exit: (d: 1 | -1) => (reduced() ? { opacity: 0, transition: { duration: 0.1 } } : { opacity: 0, x: -14 * d, scale: 0.99, filter: "blur(3px)", transition: { duration: 0.16, ease: EASE } }),
};

function Fade({ children, fill, dir, name }: { children: ReactNode; fill?: boolean; dir: 1 | -1; name?: string }) {
  return (
    <motion.div data-content={name} custom={dir} variants={fadeVariants} initial="enter" animate="center" exit="exit" className={`relative ${fill ? "flex h-full min-h-0 flex-1 flex-col" : ""}`}>
      {children}
    </motion.div>
  );
}

/**
 * Passage mini-lecteur ⇄ mode réduit : la carte change de forme d'un seul ressort ; le
 * contenu, lui, se fond sur place (sans glisser de côté), avec un léger flou de mise au point.
 */
const morphVariants = {
  enter: () => (reduced() ? { opacity: 0 } : { opacity: 0, scale: 0.96, filter: "blur(6px)" }),
  center: { opacity: 1, scale: 1, filter: "blur(0px)", transition: { duration: 0.34, ease: EASE, delay: 0.04 } },
  exit: () => (reduced() ? { opacity: 0, transition: { duration: 0.1 } } : { opacity: 0, scale: 0.98, filter: "blur(4px)", transition: { duration: 0.14, ease: EASES.in } }),
};

function Morph({ children }: { children: ReactNode }) {
  return (
    <motion.div variants={morphVariants} initial="enter" animate="center" exit="exit" className="relative h-full">
      {children}
    </motion.div>
  );
}

/**
 * Mode réduit : une barre fine par-dessus le jeu. Pochette, titre et artiste, précédent /
 * pause / suivant, et la progression en un trait. Toute la barre se déplace ; un clic hors
 * des boutons (ou sur la pochette) rend le mini-lecteur complet.
 */
function CompactBar({ n, tint, live, act, onExpand, onMove, dragged }: {
  n: MusicState["now"];
  tint: string;
  live: () => number;
  act: (a: MusicAction, v?: number) => Promise<void>;
  onExpand: () => void;
  onMove: (e: ReactPointerEvent<HTMLElement>) => void;
  dragged: RefObject<boolean>;
}) {
  return (
    <div
      className="relative flex h-full cursor-grab items-center gap-3 pr-3 pl-3 active:cursor-grabbing"
      onPointerDown={onMove}
      onClick={(e) => {
        if (dragged.current || (e.target as HTMLElement).closest("button")) return;
        onExpand();
      }}
      title="Déplacer"
    >
      {/* la pochette agrandit le lecteur : au survol, elle le montre */}
      <motion.button
        type="button"
        data-focusable
        data-autofocus={n ? undefined : true}
        onClick={onExpand}
        aria-label="Agrandir le lecteur"
        title="Agrandir le lecteur"
        initial="rest"
        animate="rest"
        whileHover="hover"
        whileTap={{ scale: 0.92 }}
        className="ibox-focusable group relative size-[3.25rem] flex-none overflow-hidden rounded-[0.95rem] bg-black/30 ring-1 ring-white/15 [--ring-radius:0.95rem]"
        style={{ boxShadow: n ? `0 10px 24px -10px ${tint}` : undefined }}
      >
        <motion.div className="absolute inset-0" animate={reduced() ? undefined : { scale: n && !n.playing ? 0.92 : 1 }} transition={SPRING.smooth}>
          <AnimatePresence initial={false}>
            <motion.div key={n?.id ?? "none"} initial={{ opacity: 0, scale: 1.1 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.45, ease: EASE }} className="absolute inset-0 overflow-hidden rounded-[0.95rem]">
              {n ? <Thumb src={n.artwork} fill /> : <div className="grid size-full place-items-center"><Logo size={30} playing={false} /></div>}
            </motion.div>
          </AnimatePresence>
        </motion.div>
        <motion.span
          aria-hidden="true"
          variants={{ rest: { opacity: 0 }, hover: { opacity: 1 } }}
          transition={TWEEN.fast}
          className="absolute inset-0 grid place-items-center bg-[rgba(12,14,24,0.5)] backdrop-blur-[2px]"
        >
          <motion.svg variants={{ rest: { scale: 0.7 }, hover: { scale: 1 } }} transition={SPRING.snappy} width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M14 10l6-6M15 4h5v5M10 14l-6 6M4 15v5h5" />
          </motion.svg>
        </motion.span>
      </motion.button>

      <div className="min-w-0 flex-1">
        <AnimatePresence mode="wait" initial={false}>
          <motion.div key={n?.id ?? "none"} initial={{ opacity: 0, y: 5 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: 0.25, ease: EASE }}>
            {n ? (
              <>
                <Marquee text={n.title} className="text-[0.9rem] leading-snug font-bold" />
                <div className="mt-0.5 flex items-center gap-1.5">
                  <AnimatePresence initial={false}>
                    {n.playing && (
                      <motion.div initial={{ opacity: 0, width: 0 }} animate={{ opacity: 1, width: "auto" }} exit={{ opacity: 0, width: 0 }} transition={SPRING.snappy} className="flex-none overflow-hidden">
                        <div className="origin-left scale-[0.8]">
                          <Equalizer playing />
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                  <NowArtistLine text={n.artist} className="min-w-0 flex-1 text-[0.76rem] font-bold text-white/55" />
                </div>
              </>
            ) : (
              <>
                <p className="truncate text-[0.9rem] font-bold">Rien en lecture</p>
                <p className="truncate text-[0.76rem] font-bold text-white/55">Ouvrir le lecteur</p>
              </>
            )}
          </motion.div>
        </AnimatePresence>
      </div>

      {n && (
        <div className="flex flex-none items-center gap-1.5">
          <Control small label="Précédent" onClick={() => void act("prev")}>
            <path d="M19 5L9 12l10 7z" fill="currentColor" />
            <path d="M6 5v14" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
          </Control>
          <motion.button
            type="button"
            data-focusable
            data-autofocus
            whileTap={{ scale: 0.86 }}
            onClick={() => {
              sound.play("select");
              void act("toggle");
            }}
            aria-label={n.playing ? "Pause" : "Lecture"}
            title={n.playing ? "Pause" : "Lecture"}
            className="ibox-focusable ibox-btn ibox-btn-primary grid size-11 place-items-center rounded-full [--ring-radius:999px]"
          >
            <AnimatePresence mode="wait" initial={false}>
              <motion.svg key={n.playing ? "pause" : "play"} width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" initial={{ scale: 0.4, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.4, opacity: 0 }} transition={TWEEN.micro}>
                {n.playing ? (
                  <>
                    <rect x="6" y="5" width="4" height="14" rx="1.4" fill="currentColor" />
                    <rect x="14" y="5" width="4" height="14" rx="1.4" fill="currentColor" />
                  </>
                ) : (
                  <path d="M8 5.5v13l10-6.5z" fill="currentColor" />
                )}
              </motion.svg>
            </AnimatePresence>
          </motion.button>
          <Control small label="Suivant" onClick={() => void act("next")}>
            <path d="M5 5l10 7-10 7z" fill="currentColor" />
            <path d="M18 5v14" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
          </Control>
        </div>
      )}

      {n && <LiveProgress live={live} durationMs={n.durationMs} trackKey={n.id} line />}
    </div>
  );
}

/** Apparition en cascade, très rapide et une seule fois (les 12 premiers éléments). */
function rise(index: number) {
  return reduced()
    ? {}
    : { initial: { opacity: 0, y: 10 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.3, ease: EASE, delay: Math.min(index, 12) * 0.025 } };
}

/** Zone qui défile ; la marge intérieure laisse la place à l'anneau de focus d'iBox. */
function Scroll({ children }: { children: ReactNode }) {
  return <div data-music-scroll className="-mx-2 min-h-0 flex-1 overflow-y-auto px-2 py-2 [scrollbar-width:none]">{children}</div>;
}

function PlaylistPicker({ track, onSaved }: { track: NonNullable<MusicState["now"]>; onSaved: (list: PlaylistChoice) => void }) {
  const [choices, setChoices] = useState<PlaylistChoice[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [writing, setWriting] = useState<string | null>(null);
  const [writeError, setWriteError] = useState(false);
  const pendingWrite = useRef(false);
  const active = useRef(false);
  const present = useIsPresent();
  useLayoutEffect(() => {
    active.current = present;
    return () => { active.current = false; };
  }, [present]);

  useEffect(() => {
    let reading = true;
    async function read() {
      const seen = new Map<string, PlaylistChoice>();
      const tokens = new Set<string>();
      let next: PageToken | undefined;
      try {
        do {
          const page = await music.playlistChoices(track.id, next);
          if (!reading) return;
          for (const list of page.items) seen.set(list.id, list);
          setChoices([...seen.values()]);
          next = page.next ?? undefined;
          if (!next || tokens.has(next.token)) break;
          tokens.add(next.token);
        } while (reading);
      } catch (error) {
        if (reading) setLoadError(error === "commande-inconnue"
          ? "Mettez à jour le plugin Music in the Box pour ajouter des titres aux playlists."
          : error === "non-connecte"
            ? "Connectez-vous à YouTube Music pour ajouter un titre à une playlist."
            : "Impossible de charger toutes les playlists.");
      } finally {
        if (reading) setLoading(false);
      }
    }
    void read();
    return () => { reading = false; };
  }, [attempt, track.id]);

  const add = async (list: PlaylistChoice) => {
    if (list.containsTrack || pendingWrite.current) return;
    pendingWrite.current = true;
    setWriting(list.id);
    setWriteError(false);
    try {
      if (!await music.addToPlaylist(track.id, list.playlistId)) throw new Error("ajout-playlist-refuse");
      cachedTracks.delete(list.id);
      loadingTracks.delete(list.id);
      if (active.current) {
        sound.play("select");
        onSaved(list);
      }
    } catch {
      if (active.current) setWriteError(true);
    } finally {
      pendingWrite.current = false;
      if (active.current) setWriting(null);
    }
  };

  return (
    <>
      <div className="flex shrink-0 items-center gap-3 rounded-2xl bg-white/10 p-2.5 ring-1 ring-white/10" data-no-i18n>
        <Thumb src={track.artwork} size={44} />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[0.98rem] font-extrabold">{track.title}</div>
          <div className="truncate text-[0.8rem] font-semibold text-white/75">{track.artist}</div>
        </div>
      </div>
      <div className="mt-3 flex min-h-0 flex-1 flex-col">
        <Scroll>
          <div className="flex flex-col gap-1" data-nav-group="music-save-playlists" aria-busy={loading || !!writing}>
            {choices.map((list) => (
              <button
                key={list.id}
                type="button"
                data-focusable
                aria-disabled={list.containsTrack || !!writing}
                onClick={() => void add(list)}
                className="ibox-focusable flex w-full items-center gap-3 rounded-2xl bg-white/5 px-2.5 py-2 text-left transition-colors [--ring-radius:1rem] hover:bg-white/12 focus-visible:bg-white/12"
              >
                <Thumb src={list.thumbnail} size={42} lazy />
                <span className="flex min-w-0 flex-1 flex-col" data-no-i18n>
                  <span className="truncate text-[0.91rem] font-extrabold">{list.title}</span>
                  {list.subtitle && <span className="truncate text-[0.78rem] font-semibold text-white/75">{list.subtitle}</span>}
                </span>
                {writing === list.id ? (
                  <span className="shrink-0 text-[0.78rem] font-bold text-white/75">Ajout en cours…</span>
                ) : list.containsTrack ? (
                  <span className="flex shrink-0 items-center gap-1.5 text-[0.78rem] font-bold text-emerald-200">
                    <Icon name="check" size="1rem" />
                    Déjà ajouté
                  </span>
                ) : (
                  <span className="grid size-8 shrink-0 place-items-center rounded-full bg-white/10" aria-hidden="true"><Icon name="plus" size="1rem" /></span>
                )}
              </button>
            ))}
          </div>
          {loading && <Loading />}
          {!loading && !loadError && choices.length === 0 && <p className="py-8 text-center text-[0.88rem] font-bold text-white/75">Aucune playlist modifiable.</p>}
          {loadError && (
            <div className="flex flex-col items-center gap-3 px-2 py-6 text-center">
              <p role="status" className="text-[0.88rem] font-bold text-white/80">{loadError}</p>
              <button type="button" data-focusable className="ibox-focusable rounded-full bg-white/10 px-4 py-2 text-[0.85rem] font-bold hover:bg-white/20" onClick={() => {
                setLoading(true);
                setLoadError(null);
                setAttempt((n) => n + 1);
              }}>Réessayer</button>
            </div>
          )}
        </Scroll>
        {writeError && <p role="alert" className="mt-2 shrink-0 rounded-xl bg-[#692923]/95 px-3 py-2 text-[0.85rem] font-bold">Ajout impossible. Réessayez.</p>}
      </div>
    </>
  );
}

function Header({ app, playing, onClose, onMove, onCompact }: { app: string | null; playing: boolean; onClose: () => void; onMove: (e: ReactPointerEvent<HTMLElement>) => void; onCompact: () => void }) {
  return (
    // tout le haut de la carte, d'un bord à l'autre, sert de poignée
    <div className="-mx-5 -mt-5 cursor-grab px-5 pt-2.5 pb-1 active:cursor-grabbing" onPointerDown={onMove} title="Déplacer">
      <Grip />
      <div className="flex items-center gap-2.5">
        <Logo size={30} playing={playing} />
        <div className="min-w-0 flex-1 truncate text-[0.8rem] font-bold text-white/55">{app ?? ""}</div>
        <SizeButton shrink onClick={onCompact} />
        <RoundButton icon="x" label="Fermer" onClick={onClose} />
      </div>
    </div>
  );
}

/** Réduire (flèches vers l'intérieur) ou agrandir (vers l'extérieur) le lecteur. */
function SizeButton({ shrink, onClick, className = "size-10" }: { shrink?: boolean; onClick: () => void; className?: string }) {
  const label = shrink ? "Mode réduit" : "Agrandir le lecteur";
  return (
    <motion.button
      type="button"
      data-focusable
      onClick={onClick}
      aria-label={label}
      title={label}
      whileHover={reduced() ? undefined : "hover"}
      whileTap={{ scale: 0.88 }}
      className={`ibox-focusable grid flex-none place-items-center rounded-full bg-white/10 transition-colors duration-150 [--ring-radius:999px] hover:bg-white/20 ${className}`}
    >
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {/* au survol, les deux flèches se rapprochent (réduire) ou s'écartent (agrandir) */}
        <motion.g variants={{ hover: shrink ? { x: -1, y: 1 } : { x: 1, y: -1 } }} transition={SPRING.snappy}>
          {shrink ? <path d="M20 4l-6 6M14 5v5h5" /> : <path d="M14 10l6-6M15 4h5v5" />}
        </motion.g>
        <motion.g variants={{ hover: shrink ? { x: 1, y: -1 } : { x: -1, y: 1 } }} transition={SPRING.snappy}>
          {shrink ? <path d="M4 20l6-6M10 19v-5H5" /> : <path d="M10 14l-6 6M4 15v5h5" />}
        </motion.g>
      </svg>
    </motion.button>
  );
}

/** Petite barre de saisie : on comprend qu'on peut attraper la carte pour la déplacer. */
function Grip() {
  return <div aria-hidden="true" className="mx-auto mb-2 h-1.5 w-11 rounded-full bg-white/25" />;
}

function RoundButton({ icon, label, onClick }: { icon: IconName; label: string; onClick: () => void }) {
  return (
    <button type="button" data-focusable onClick={onClick} aria-label={label} title={label} className="ibox-focusable grid size-10 flex-none place-items-center rounded-full bg-white/10 transition-[background-color,transform] duration-150 [--ring-radius:999px] hover:bg-white/20 active:scale-90">
      <Icon name={icon} size="1.1rem" />
    </button>
  );
}

/** Accès rapide en icône, coloré comme les tons d'iBox. */
function Tile({ view, label, tone, index, onClick, disabled }: { view: Tab; label: string; tone: string; index: number; onClick: () => void; disabled?: boolean }) {
  return (
    <motion.button
      type="button"
      data-focusable
      disabled={disabled}
      aria-label={label}
      title={label}
      onClick={() => {
        sound.play("select");
        onClick();
      }}
      {...rise(index + 2)}
      whileHover={reduced() ? undefined : { y: -2 }}
      whileTap={{ scale: 0.92 }}
      className={`ibox-focusable ${tone} grid h-12 place-items-center rounded-2xl bg-[color-mix(in_srgb,var(--tone)_34%,transparent)] text-[color-mix(in_srgb,var(--tone)_40%,#ffffff)] shadow-[inset_0_-3px_0_color-mix(in_srgb,var(--tone)_45%,transparent)] [--ring-radius:1rem] hover:bg-[color-mix(in_srgb,var(--tone)_50%,transparent)] disabled:opacity-40`}
    >
      <ViewIcon view={view} size={22} />
    </motion.button>
  );
}

/** Icônes des vues : playlists, file « À suivre », recherche. */
function ViewIcon({ view, size }: { view: Tab; size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {view === "lists" ? (
        <>
          <rect x="3" y="3" width="7.5" height="7.5" rx="2" />
          <rect x="13.5" y="3" width="7.5" height="7.5" rx="2" />
          <rect x="3" y="13.5" width="7.5" height="7.5" rx="2" />
          <path d="M14 21v-6.5l6-1.5" />
          <circle cx="12.6" cy="20.2" r="1.6" fill="currentColor" />
        </>
      ) : view === "queue" ? (
        <>
          <path d="M3 6h12M3 12h12M3 18h7" />
          <path d="M15 15.5v6l5-3z" fill="currentColor" />
        </>
      ) : view === "lyrics" ? (
        // micro : les paroles, pour chanter avec
        <>
          <rect x="9" y="3" width="6" height="11" rx="3" />
          <path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7" />
        </>
      ) : (
        <>
          <circle cx="10.5" cy="10.5" r="6.5" />
          <path d="M20 20l-4.6-4.6" />
        </>
      )}
    </svg>
  );
}

/** Onglets en icônes, pastille qui glisse (comme le sélecteur d'iBox). */
/**
 * Onglets en pastilles. `wide` : toute la largeur, chaque onglet avec son nom à côté de l'icône
 * (filtres de la recherche, sous le champ).
 */
function IconTabs<T extends string>({ value, onChange, items, small, wide }: { value: T; onChange: (v: T) => void; items?: { value: T; label: string; tone: string; icon: ReactNode }[]; small?: boolean; wide?: boolean }) {
  const list = items ?? (TABS.map((t) => ({ ...t, icon: <ViewIcon view={t.value} size={20} /> })) as unknown as { value: T; label: string; tone: string; icon: ReactNode }[]);
  const id = small ? "music-subtab" : "music-tab";
  return (
    <div role="tablist" className={`${wide ? "flex w-full" : "inline-flex"} rounded-full bg-white/10 p-1`}>
      {list.map((t) => {
        const active = t.value === value;
        return (
          <button
            key={t.value}
            type="button"
            role="tab"
            data-focusable
            aria-selected={active}
            aria-label={t.label}
            title={t.label}
            onClick={() => {
              if (!active) {
                sound.play("toggle");
                onChange(t.value);
              }
            }}
            className={`ibox-focusable ${t.tone} relative grid place-items-center rounded-full transition-[color,transform] duration-150 [--ring-radius:999px] active:scale-90 ${wide ? "h-9 min-w-0 flex-1 px-2" : small ? "h-9 w-12" : "h-10 w-14"} ${active ? "text-white" : "text-white/55 hover:text-white"}`}
          >
            {active && (
              <motion.span
                layoutId={id}
                transition={reduced() ? { duration: 0 } : SPRING.snappy}
                className="absolute inset-0 rounded-full bg-[color-mix(in_srgb,var(--tone)_55%,transparent)] shadow-[inset_0_-3px_0_color-mix(in_srgb,var(--tone)_60%,transparent)]"
              />
            )}
            {wide ? (
              <span className="relative flex min-w-0 items-center gap-1.5">
                <span className="flex-none">{t.icon}</span>
                <span className="truncate text-[0.8rem] font-bold">{t.label}</span>
              </span>
            ) : (
              <span className="relative">{t.icon}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

// ——— Lecteur ———

function Player({ n, tint, live, onSeek, act, onSave }: {
  n: NonNullable<MusicState["now"]>;
  tint: string;
  live: () => number;
  onSeek: (ms: number) => void;
  act: (a: MusicAction, v?: number) => Promise<void>;
  onSave?: () => void;
}) {
  return (
    <div className="mt-3 flex flex-col items-center">
      {/* pochette au centre, en grand ; le cœur dans son coin */}
      <motion.div
        className="relative size-[208px] overflow-hidden rounded-[1.6rem] bg-black/30 ring-1 ring-white/15"
        style={{ boxShadow: `0 22px 50px -18px ${tint}` }}
        animate={reduced() ? undefined : { scale: n.playing ? 1 : 0.96 }}
        transition={SPRING.smooth}
      >
        <AnimatePresence initial={false}>
          <motion.div key={n.id} initial={{ opacity: 0, scale: 1.06 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.45, ease: EASE }} className="absolute inset-0">
            <Thumb src={n.artwork} fill />
          </motion.div>
        </AnimatePresence>
        {n.liked != null && <Heart liked={n.liked} onClick={() => void act("like")} />}
      </motion.div>

      <AnimatePresence mode="wait" initial={false}>
        <motion.div key={n.id} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: 0.25, ease: EASE }} className={`mt-4 grid w-full min-w-0 items-center text-center ${onSave ? "grid-cols-[2.5rem_minmax(0,1fr)_2.5rem] gap-1" : ""}`}>
          {onSave && <span aria-hidden="true" />}
          <div className="min-w-0">
            <Marquee text={n.title} center className="font-display text-[1.3rem] leading-tight font-semibold" />
            <NowArtistLine text={n.artist} center className="mt-1 text-[0.88rem] font-bold text-white/55" />
          </div>
          {onSave && (
            <button type="button" data-focusable data-music-save aria-label="Ajouter à une playlist" title="Ajouter à une playlist" onClick={onSave} className="ibox-focusable grid size-10 place-items-center rounded-full bg-white/10 transition-colors [--ring-radius:999px] hover:bg-white/20">
              <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <path d="M4 6h13M4 11h13M4 16h7m7-3v8m-4-4h8" />
              </svg>
            </button>
          )}
        </motion.div>
      </AnimatePresence>

      <div className="mt-4 w-full">
        <LiveProgress live={live} durationMs={n.durationMs} canSeek={n.canSeek} trackKey={n.id} onSeek={onSeek} />
      </div>

      <div className="mt-3 flex w-full items-center justify-between">
        <Toggle label="Lecture aléatoire" active={!!n.shuffle} hidden={n.shuffle == null && n.source !== "youtube"} onClick={() => void act("shuffle")}>
          <path d="M16 3h5v5M4 20L21 3M21 16v5h-5M15 15l6 6M4 4l5 5" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
        </Toggle>
        <div className="flex items-center gap-3">
          <Control label="Précédent" onClick={() => void act("prev")}>
            <path d="M19 5L9 12l10 7z" fill="currentColor" />
            <path d="M6 5v14" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
          </Control>
          <motion.button
            type="button"
            data-focusable
            data-autofocus
            whileTap={{ scale: 0.88 }}
            onClick={() => {
              sound.play("select");
              void act("toggle");
            }}
            aria-label={n.playing ? "Pause" : "Lecture"}
            title={n.playing ? "Pause" : "Lecture"}
            className="ibox-focusable ibox-btn ibox-btn-primary grid size-14 place-items-center rounded-full [--ring-radius:999px]"
          >
            <AnimatePresence mode="wait" initial={false}>
              <motion.svg key={n.playing ? "pause" : "play"} width="22" height="22" viewBox="0 0 24 24" aria-hidden="true" initial={{ scale: 0.4, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.4, opacity: 0 }} transition={TWEEN.micro}>
                {n.playing ? (
                  <>
                    <rect x="6" y="5" width="4" height="14" rx="1.4" fill="currentColor" />
                    <rect x="14" y="5" width="4" height="14" rx="1.4" fill="currentColor" />
                  </>
                ) : (
                  <path d="M8 5.5v13l10-6.5z" fill="currentColor" />
                )}
              </motion.svg>
            </AnimatePresence>
          </motion.button>
          <Control label="Suivant" onClick={() => void act("next")}>
            <path d="M5 5l10 7-10 7z" fill="currentColor" />
            <path d="M18 5v14" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
          </Control>
        </div>
        <Toggle
          label={n.repeat === "one" ? "Répéter le titre" : n.repeat === "all" ? "Répéter la liste" : "Répétition désactivée"}
          active={!!n.repeat && n.repeat !== "none"}
          hidden={n.repeat == null && n.source !== "youtube"}
          badge={n.repeat === "one" ? "1" : undefined}
          onClick={() => void act("repeat")}
        >
          <path d="M17 2l4 4-4 4M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4M21 13v2a3 3 0 0 1-3 3H3" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
        </Toggle>
      </div>

      {n.volume != null && <VolumeBar value={n.volume} onChange={(v) => void act("volume", v)} />}
    </div>
  );
}

/** Cœur « J'aime » posé dans le coin de la pochette ; petit rebond quand on aime. */
function Heart({ liked, onClick }: { liked: boolean; onClick: () => void }) {
  return (
    <motion.button
      type="button"
      data-focusable
      aria-pressed={liked}
      aria-label={liked ? "Retirer des titres aimés" : "J’aime"}
      title={liked ? "Retirer des titres aimés" : "J’aime"}
      whileTap={{ scale: 0.8 }}
      onClick={() => {
        sound.play("select");
        onClick();
      }}
      className="ibox-focusable tone-pink absolute right-2.5 bottom-2.5 grid size-10 place-items-center rounded-full bg-[rgba(20,24,40,0.55)] backdrop-blur-md [--ring-radius:999px] hover:bg-[rgba(20,24,40,0.75)]"
    >
      <motion.svg
        key={String(liked)}
        initial={liked && !reduced() ? { scale: 0.3 } : false}
        animate={{ scale: [null, 1.25, 1] }}
        transition={SPRING.pop}
        width="18"
        height="18"
        viewBox="0 0 24 24"
        fill={liked ? "#ff8fb8" : "none"}
        stroke={liked ? "#ff8fb8" : "#ffffff"}
        strokeWidth="2.2"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1.1L12 21l7.8-7.6 1-1.1a5.5 5.5 0 0 0 0-7.7z" />
      </motion.svg>
    </motion.button>
  );
}

function Control({ label, onClick, children, small }: { label: string; onClick: () => void; children: ReactNode; small?: boolean }) {
  return (
    <motion.button
      type="button"
      data-focusable
      aria-label={label}
      title={label}
      whileTap={{ scale: 0.86 }}
      onClick={() => {
        sound.play("select");
        onClick();
      }}
      className={`ibox-focusable grid place-items-center rounded-full transition-colors [--ring-radius:999px] ${small ? "size-9 bg-transparent hover:bg-white/12" : "size-11 bg-white/10 hover:bg-white/20"}`}
    >
      <svg width={small ? 16 : 20} height={small ? 16 : 20} viewBox="0 0 24 24" aria-hidden="true">
        {children}
      </svg>
    </motion.button>
  );
}

function Toggle({ label, active, hidden, badge, onClick, children }: { label: string; active: boolean; hidden?: boolean; badge?: string; onClick: () => void; children: ReactNode }) {
  return (
    <motion.button
      type="button"
      data-focusable
      aria-label={label}
      aria-pressed={active}
      title={label}
      whileTap={{ scale: 0.85, rotate: active ? 0 : -8 }}
      onClick={() => {
        sound.play("toggle");
        onClick();
      }}
      className={`ibox-focusable relative grid size-10 place-items-center rounded-full transition-colors duration-200 [--ring-radius:999px] ${hidden ? "invisible" : ""} ${active ? "bg-[color-mix(in_srgb,var(--accent)_30%,transparent)] text-[var(--accent)]" : "text-white/55 hover:bg-white/10 hover:text-white"}`}
    >
      <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
        {children}
      </svg>
      <AnimatePresence>
        {badge && (
          <motion.span initial={{ scale: 0 }} animate={{ scale: 1 }} exit={{ scale: 0 }} transition={SPRING.pop} className="absolute -top-0.5 -right-0.5 grid size-4 place-items-center rounded-full bg-[var(--accent)] text-[0.6rem] font-extrabold text-[var(--ibox-on-accent)]">
            {badge}
          </motion.span>
        )}
      </AnimatePresence>
    </motion.button>
  );
}

/**
 * Volume : le remplissage suit la main avec un ressort ; tiré au-delà du maximum (ou du
 * minimum), la barre s'étire comme un élastique et revient en rebondissant ; une montée
 * brusque au maximum « cogne » la butée. Les ondes du haut-parleur suivent le niveau.
 */
function VolumeBar({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  const track = useRef<HTMLDivElement>(null);
  const [local, setLocal] = useState<number | null>(null);
  const shown = local ?? value;
  const level = useSpring(shown / 100, { stiffness: 340, damping: 19, mass: 0.6 });
  const stretch = useMotionValue(1);
  const [origin, setOrigin] = useState<"left" | "right">("left");
  const [knock, setKnock] = useState(0);
  const prev = useRef(shown);
  const lastSend = useRef(0);
  const pending = useRef<number | null>(null);
  const release = useRef<number | undefined>(undefined);

  useEffect(() => {
    level.set(shown / 100);
    // arrivée brusque en butée : la barre cogne et rebondit, le haut-parleur tremble
    if ((shown === 100 && prev.current < 90) || (shown === 0 && prev.current > 10)) {
      if (!reduced()) {
        setOrigin(shown === 0 ? "right" : "left");
        void animate(stretch, [1, 1.07, 0.985, 1], { duration: 0.5, ease: "easeOut" });
      }
      setKnock((k) => k + 1);
    }
    prev.current = shown;
  }, [shown, level, stretch]);

  const fill = useTransform(level, (v) => `scaleX(${Math.max(0, v)})`);
  const knob = useTransform(level, (v) => `${Math.max(0, Math.min(1, v)) * 100}%`);

  const send = (v: number, force = false) => {
    pending.current = v;
    const now = Date.now();
    if (force || now - lastSend.current > 90) {
      lastSend.current = now;
      pending.current = null;
      onChange(v);
    }
  };
  const fromPointer = (x: number) => {
    const r = track.current!.getBoundingClientRect();
    return (x - r.left) / r.width;
  };
  const set = (v: number) => {
    window.clearTimeout(release.current);
    setLocal(v);
    send(v);
  };
  const handle = (clientX: number) => {
    const raw = fromPointer(clientX);
    const over = raw > 1 ? raw - 1 : raw < 0 ? raw : 0;
    // élastique : plus on tire, moins ça s'étire
    if (over !== 0 && !reduced()) {
      setOrigin(over > 0 ? "left" : "right");
      stretch.set(1 + 0.07 * (1 - Math.exp(-Math.abs(over) * 5)));
    } else stretch.set(1);
    set(Math.round(Math.max(0, Math.min(1, raw)) * 100));
  };
  const end = () => {
    if (pending.current != null) send(pending.current, true);
    // l'élastique revient en rebondissant
    void animate(stretch, 1, SPRING.pop);
    release.current = window.setTimeout(() => setLocal(null), 900);
  };
  const onKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowUp" ? 5 : e.key === "ArrowLeft" || e.key === "ArrowDown" ? -5 : e.key === "End" ? 100 : e.key === "Home" ? -100 : 0;
    if (!step) return;
    e.preventDefault();
    e.stopPropagation();
    const v = Math.max(0, Math.min(100, shown + step));
    window.clearTimeout(release.current);
    setLocal(v);
    send(v, true);
    release.current = window.setTimeout(() => setLocal(null), 900);
  };

  return (
    <div className="mt-3 flex w-full items-center gap-3 rounded-2xl bg-white/6 px-3 py-2.5">
      <Speaker level={shown} knock={knock} />
      <div
        ref={track}
        role="slider"
        tabIndex={0}
        data-focusable
        data-nav-capture="x"
        aria-label="Volume"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={shown}
        onKeyDown={onKey}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          handle(e.clientX);
        }}
        onPointerMove={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && handle(e.clientX)}
        onPointerUp={end}
        onPointerCancel={end}
        className="ibox-focusable group relative flex h-6 flex-1 cursor-pointer touch-none items-center [--ring-radius:999px]"
      >
        <motion.div className="relative h-2 w-full rounded-full bg-white/12" style={{ scaleX: stretch, transformOrigin: origin }}>
          <motion.div className="absolute inset-0 origin-left rounded-full bg-[linear-gradient(90deg,var(--ibox-sky),var(--ibox-lavender))] will-change-transform" style={{ transform: fill }} />
        </motion.div>
        <motion.div
          key={knock}
          aria-hidden="true"
          className="pointer-events-none absolute size-4 -translate-x-1/2 rounded-full bg-white shadow-[0_2px_8px_rgba(0,0,0,0.35)] opacity-0 transition-opacity duration-200 group-hover:opacity-100 group-focus-visible:opacity-100"
          style={{ left: knob }}
          initial={knock ? { scale: 1.5 } : false}
          animate={{ scale: 1 }}
          transition={SPRING.pop}
        />
      </div>
      <span aria-hidden="true" className="w-[18px] flex-none" />
    </div>
  );
}

/** Haut-parleur : aucune onde à 0, une à faible volume, deux au-delà ; tremble en butée. */
function Speaker({ level, knock }: { level: number; knock: number }) {
  const waves = level === 0 ? 0 : level < 50 ? 1 : 2;
  return (
    <motion.svg
      key={knock}
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="flex-none text-white/70"
      aria-hidden="true"
      initial={knock && !reduced() ? { rotate: -12 } : false}
      animate={{ rotate: [null, 10, -6, 0] }}
      transition={TWEEN.base}
    >
      <path d="M11 5L6 9H2v6h4l5 4z" fill="currentColor" fillOpacity={0.25} />
      <motion.path d="M15.5 8.5a5 5 0 0 1 0 7" animate={{ opacity: waves >= 1 ? 1 : 0, pathLength: waves >= 1 ? 1 : 0 }} transition={TWEEN.fast} />
      <motion.path d="M18.5 5.5a9 9 0 0 1 0 13" animate={{ opacity: waves >= 2 ? 1 : 0, pathLength: waves >= 2 ? 1 : 0 }} transition={TWEEN.fast} />
      <motion.path d="M16 9.5l5 5M21 9.5l-5 5" animate={{ opacity: waves === 0 ? 1 : 0 }} transition={TWEEN.micro} />
    </motion.svg>
  );
}

/** Rappel du titre en cours dans la vue agrandie. */
function NowBar({ n, live, onToggle }: { n: NonNullable<MusicState["now"]>; live: () => number; onToggle: () => void }) {
  return (
    <div className="mt-4 flex items-center gap-3 rounded-2xl bg-white/8 p-2 pr-3">
      <div className="size-12 flex-none overflow-hidden rounded-xl ring-1 ring-white/10">
        <Thumb src={n.artwork} fill />
      </div>
      <div className="min-w-0 flex-1">
        <Marquee text={n.title} className="text-[0.92rem] font-bold" />
        <NowArtistLine text={n.artist} className="text-[0.78rem] font-bold text-white/50" />
        <LiveProgress live={live} durationMs={n.durationMs} trackKey={n.id} compact />
      </div>
      <motion.button whileTap={{ scale: 0.86 }} type="button" data-focusable onClick={onToggle} aria-label={n.playing ? "Pause" : "Lecture"} title={n.playing ? "Pause" : "Lecture"} className="ibox-focusable grid size-10 flex-none place-items-center rounded-full bg-white/10 [--ring-radius:999px] hover:bg-white/20">
        <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
          {n.playing ? (
            <>
              <rect x="6" y="5" width="4" height="14" rx="1.4" fill="currentColor" />
              <rect x="14" y="5" width="4" height="14" rx="1.4" fill="currentColor" />
            </>
          ) : (
            <path d="M8 5.5v13l10-6.5z" fill="currentColor" />
          )}
        </svg>
      </motion.button>
    </div>
  );
}

/**
 * Texte qui défile quand il est trop long (titre, artiste), comme dans les applis de musique :
 * une pause, un défilement lent, puis la copie qui enchaîne ; fondu sur les bords.
 * S’il tient, il reste immobile (centré si demandé). Animations réduites : coupé avec « … ».
 */
function Marquee({ text, className = "", center }: { text: string; className?: string; center?: boolean }) {
  // Les mêmes éléments restent en place, qu'il défile ou non : la mesure suit toujours le
  // vrai cadre (avant, passer d'un mode à l'autre laissait l'observateur sur un élément
  // retiré, et le texte ne repartait plus).
  const box = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLSpanElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const measure = () => {
      const b = box.current, i = inner.current;
      if (!b || !i) return;
      // largeur de mise en page : le zoom d'ouverture de la carte (scale) ne la fausse pas
      const textW = i.offsetWidth;
      setWidth(textW - b.clientWidth > 2 ? textW : 0);
    };
    measure();
    const ro = new ResizeObserver(measure);
    if (box.current) ro.observe(box.current);
    if (inner.current) ro.observe(inner.current);
    // la police (Cal Sans) peut arriver après la première mesure
    document.fonts?.ready.then(measure).catch(() => {});
    return () => ro.disconnect();
  }, [text]);
  const GAP = 44;
  const scroll = width > 0 && !reduced();
  // Animation du navigateur, en boucle sans fin : elle ne dépend pas des rendus de React.
  useEffect(() => {
    const el = track.current;
    if (!scroll || !el) return;
    const d = width + GAP;
    const pause = 1600;
    const total = (d / 38) * 1000 + pause; // vitesse de lecture : environ 38 px/s
    const a = el.animate(
      [{ transform: "translateX(0)" }, { transform: "translateX(0)", offset: pause / total }, { transform: `translateX(${-d}px)` }],
      { duration: total, iterations: Infinity, easing: "linear" },
    );
    return () => a.cancel();
  }, [scroll, width, text]);
  const fade = "linear-gradient(90deg, transparent, #000 9%, #000 91%, transparent)";
  return (
    <div
      ref={box}
      className={`relative overflow-hidden whitespace-nowrap ${scroll ? "" : `text-ellipsis ${center ? "text-center" : ""}`} ${className}`}
      style={scroll ? { maskImage: fade, WebkitMaskImage: fade } : undefined}
      title={scroll ? text : undefined}
    >
      <div ref={track} className={scroll ? "inline-flex pl-[9%]" : "inline"}>
        <span ref={inner}>{text}</span>
        {scroll && <span aria-hidden="true" style={{ paddingLeft: GAP }}>{text}</span>}
      </div>
    </div>
  );
}

function Thumb({ src, fill, size, round, lazy }: { src: string | null; fill?: boolean; size?: number; round?: boolean; lazy?: boolean }) {
  const style = fill ? undefined : { width: size, height: size };
  const cls = fill ? "size-full" : `flex-none ${round ? "rounded-full" : "rounded-xl"}`;
  return src ? (
    <img src={src} alt="" draggable={false} loading={lazy ? "lazy" : undefined} decoding={lazy ? "async" : undefined} className={`${cls} object-cover`} style={style} />
  ) : (
    <div className={`${cls} grid place-items-center bg-white/8 text-white/40`} style={style}>
      <Icon name="sound" size="40%" />
    </div>
  );
}

// ——— Listes ———

/**
 * Une ligne de liste. Ses noms d'artistes (pont 7) mènent chacun à la fiche de l'artiste : à la
 * souris d'un clic, au clavier et à la manette par → depuis la ligne (puis ← → entre les noms,
 * ↑ ↓ pour en sortir). Le reste de la ligne lance le titre.
 */
function Row({ title, artist, artists, duration, thumbnail, index, current, playing, first, round, lazy, onClick }: { title: string; artist: string; artists?: ArtistRef[]; duration?: string | null; thumbnail: string | null; index: number; current?: boolean; playing?: boolean; first?: boolean; round?: boolean; lazy?: boolean; onClick: () => void }) {
  const open = useContext(ArtistOpen);
  const linked = !!open && !!artists?.some((a) => a.id);
  const Item = lazy ? "div" : motion.div;
  return (
    <Item
      role="button"
      tabIndex={0}
      data-focusable
      data-row
      data-nav-capture={linked ? "x" : undefined}
      data-autofocus={first || undefined}
      onClick={onClick}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === " ") {
          // comme un bouton : Espace lance le titre (et ne met pas la lecture en pause)
          e.preventDefault();
          onClick();
        } else if (linked && (e.key === "ArrowRight" || e.key === "ArrowLeft")) {
          e.preventDefault();
          e.stopPropagation();
          const first = e.currentTarget.querySelector<HTMLElement>("[data-artist-link]");
          if (e.key === "ArrowRight" && first) input.focus(first, { sound: true });
          else input.dispatch(e.key === "ArrowRight" ? "right" : "left");
        }
      }}
      {...(!lazy && { ...rise(index), whileTap: { scale: 0.98 } })}
      className={`ibox-focusable flex w-full min-w-0 cursor-pointer items-center gap-3 rounded-2xl p-2 text-left transition-colors [--ring-radius:1rem] ${current ? "bg-white/12" : "hover:bg-white/10"}`}
    >
      <Thumb src={thumbnail} size={44} round={round} lazy={lazy} />
      <div className="min-w-0 flex-1">
        <div className="truncate text-[0.9rem] font-bold">{title}</div>
        {artist && <ArtistLine artists={artists} text={artist} inner className="truncate text-[0.78rem] font-bold text-white/50" />}
      </div>
      {current && <Equalizer playing={!!playing} />}
      {duration && <span className="flex-none text-[0.75rem] font-bold tracking-[-0.04em] text-white/45 tabular-nums">{duration}</span>}
    </Item>
  );
}

// ——— Ajout à la file ———

/** Ajoute un titre à la file d'attente (null : pas de YouTube Music, ou pont trop ancien). */
const QueueAdd = createContext<((videoId: string) => Promise<boolean>) | null>(null);

type RowProps = Parameters<typeof Row>[0];

/** Ligne d'un titre, avec son bouton « Ajouter à la file d'attente » quand c'est possible. */
function TrackRow({ videoId, ...row }: RowProps & { videoId: string }) {
  const add = useContext(QueueAdd);
  if (!add) return <Row {...row} />;
  return (
    <div className="flex items-center gap-1">
      <Row {...row} />
      <AddToQueue videoId={videoId} title={row.title} add={add} />
    </div>
  );
}

function AddToQueue({ videoId, title, add }: { videoId: string; title: string; add: (videoId: string) => Promise<boolean> }) {
  const [done, setDone] = useState(false);
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const label = done ? `« ${title} » ajouté à la file d’attente` : `Ajouter « ${title} » à la file d’attente`;
  return (
    <motion.button
      type="button"
      data-focusable
      aria-label={label}
      title={done ? "Ajouté à la file d’attente" : "Ajouter à la file d’attente"}
      whileTap={{ scale: 0.88 }}
      onClick={() => {
        sound.play("select");
        void add(videoId).then((ok) => {
          if (!ok) return;
          setDone(true);
          window.clearTimeout(timer.current);
          timer.current = window.setTimeout(() => setDone(false), 1800);
        });
      }}
      className={`ibox-focusable grid size-9 flex-none place-items-center rounded-full transition-colors [--ring-radius:999px] ${done ? "bg-[color-mix(in_srgb,var(--accent)_30%,transparent)] text-[var(--accent)]" : "text-white/40 hover:bg-white/10 hover:text-white"}`}
    >
      <AnimatePresence mode="wait" initial={false}>
        <motion.span key={done ? "ok" : "add"} initial={{ scale: 0.4, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.4, opacity: 0 }} transition={reduced() ? { duration: 0 } : TWEEN.fast} className="grid place-items-center">
          <Icon name={done ? "check" : "plus"} size="1.1rem" />
        </motion.span>
      </AnimatePresence>
    </motion.button>
  );
}

// ——— Noms d'artistes ———

/** Ouvre la fiche d'un artiste (null : pas de YouTube Music, les noms restent du texte). */
const ArtistOpen = createContext<((a: ArtistRef) => void) | null>(null);
/** Artistes du titre en cours, tels que la file les donne (absent : on ne les connaît pas). */
const NowArtists = createContext<ArtistRef[] | undefined>(undefined);

/** Ligne d'artistes du titre en cours (lecteur, barre réduite, barre « en cours »). */
function NowArtistLine({ text, center, className }: { text: string; center?: boolean; className?: string }) {
  const artists = useContext(NowArtists);
  const open = useContext(ArtistOpen);
  if (!open || !artists?.some((a) => a.id)) return <Marquee text={text} center={center} className={className} />;
  return <ArtistLine artists={artists} text={text} className={`truncate ${center ? "text-center" : ""} ${className ?? ""}`} />;
}

/**
 * Noms d'artistes, chacun cliquable quand il a sa page (« A, B ») ; sans page (vidéo importée,
 * chaîne d'utilisateur), le nom reste du texte, sans effet de lien. `inner` : dans une ligne
 * cliquable (on y entre par → depuis la ligne, voir `Row`).
 */
function ArtistLine({ artists, text, inner, className }: { artists?: ArtistRef[]; text: string; inner?: boolean; className?: string }) {
  const open = useContext(ArtistOpen);
  const list = (artists ?? []).filter((a) => a.name);
  if (!open || !list.some((a) => a.id)) return <div className={className}>{text}</div>;
  const keys = (e: ReactKeyboardEvent<HTMLButtonElement>) => {
    const row = e.currentTarget.closest<HTMLElement>("[data-row]");
    if (!row) return;
    const links = Array.from(row.querySelectorAll<HTMLElement>("[data-artist-link]"));
    const i = links.indexOf(e.currentTarget);
    const go = (el: HTMLElement) => input.focus(el, { sound: true });
    if (e.key === "ArrowRight") i < links.length - 1 ? go(links[i + 1]) : (go(row), input.dispatch("right"));
    else if (e.key === "ArrowLeft") go(i > 0 ? links[i - 1] : row);
    else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      go(row);
      input.dispatch(e.key === "ArrowUp" ? "up" : "down");
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };
  return (
    <div className={className}>
      {list.map((a, i) => (
        <span key={`${a.name}-${i}`}>
          {i > 0 && ", "}
          {a.id ? (
            <button
              type="button"
              data-focusable
              data-artist-link
              data-nav-inner={inner || undefined}
              data-nav-capture={inner ? "xy" : undefined}
              tabIndex={inner ? -1 : 0}
              title={`Ouvrir la page de ${a.name}`}
              onClick={(e) => {
                e.stopPropagation();
                sound.play("select");
                open(a);
              }}
              onKeyDown={inner ? keys : undefined}
              // surlignage plutôt qu'anneau : la ligne tronquée rognerait un anneau
              className="-mx-1 inline cursor-pointer rounded-md px-1 decoration-white/40 underline-offset-2 outline-none transition-colors hover:text-white hover:underline focus:bg-[color-mix(in_srgb,var(--accent)_38%,transparent)] focus:text-white"
            >
              {a.name}
            </button>
          ) : (
            a.name
          )}
        </span>
      ))}
    </div>
  );
}

function Card({ list, index, onClick }: { list: Playlist; index: number; onClick: () => void }) {
  return (
    <motion.button
      type="button"
      data-focusable
      data-autofocus={index === 0 || undefined}
      onClick={() => {
        sound.play("select");
        onClick();
      }}
      {...rise(index)}
      whileHover={reduced() ? undefined : { y: -3 }}
      whileTap={{ scale: 0.96 }}
      className="ibox-focusable flex flex-col gap-2 rounded-2xl bg-white/6 p-2 text-left transition-colors [--ring-radius:1rem] hover:bg-white/12"
    >
      <div className="aspect-square w-full overflow-hidden rounded-xl ring-1 ring-white/10">
        <Thumb src={list.thumbnail} fill />
      </div>
      <div className="px-1 pb-0.5">
        <div className="truncate text-[0.88rem] font-bold">{list.title}</div>
        <div className="truncate text-[0.75rem] font-bold text-white/50">{list.subtitle}</div>
      </div>
    </motion.button>
  );
}

/** En-tête d'une fiche (playlist, artiste) : image, nom, gros bouton lecture. */
function DetailHeader({ image, round, title, subtitle, onPlay, playLabel }: { image: string | null; round?: boolean; title: string; subtitle?: string; onPlay?: () => void; playLabel: string }) {
  return (
    <div className="flex items-center gap-4">
      <motion.div initial={reduced() ? false : { scale: 0.85, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={SPRING.smooth} className={`size-20 flex-none overflow-hidden ring-1 ring-white/10 ${round ? "rounded-full" : "rounded-2xl"}`}>
        <Thumb src={image} fill />
      </motion.div>
      <div className="min-w-0 flex-1">
        <div className="truncate font-display text-[1.2rem] font-semibold">{title}</div>
        {subtitle && <div className="truncate text-[0.78rem] font-bold text-white/50">{subtitle}</div>}
      </div>
      <motion.button type="button" data-focusable data-autofocus aria-label={playLabel} title={playLabel} disabled={!onPlay} whileTap={onPlay ? { scale: 0.88 } : undefined} onClick={onPlay} className="ibox-focusable ibox-btn ibox-btn-primary grid size-14 flex-none place-items-center rounded-full [--ring-radius:999px] disabled:opacity-40">
        <Icon name="play" size="1.4rem" />
      </motion.button>
    </div>
  );
}

type PlayItem = (i: { videoId?: string; playlistId?: string; index?: number }, memo?: Launch) => void;

const PlaylistTrack = memo(function PlaylistTrack({ track, index, current, playing, launch, onPlay }: { track: Track; index: number; current: boolean; playing: boolean; launch: Launch; onPlay: PlayItem }) {
  const lazy = index >= 12;
  return (
    <div className={lazy ? "[contain-intrinsic-block-size:auto_calc(44px_+_1rem)] [content-visibility:auto]" : undefined}>
      <TrackRow videoId={track.videoId} index={index} title={track.title} artist={track.artist} artists={track.artists} duration={track.duration} thumbnail={track.thumbnail} current={current} playing={playing} lazy={lazy} onClick={() => onPlay({ videoId: track.videoId, playlistId: launch.playlistId, index }, launch)} />
    </div>
  );
});

const PlaylistDetail = memo(function PlaylistDetail({ detail, currentId, playing, onPlay }: { detail: { list: Playlist; tracks: Track[] | null }; currentId: string | undefined; playing: boolean; onPlay: PlayItem }) {
  const { list } = detail;
  const tracks = useDeferredValue(detail.tracks, (detail.tracks?.length ?? 0) > 48 ? null : detail.tracks);
  const launch = useMemo(() => launchOf(list), [list]);
  return (
    <>
      <DetailHeader image={list.thumbnail} title={list.title} subtitle={list.subtitle} playLabel="Lire la playlist" onPlay={() => onPlay({ playlistId: list.playlistId }, launch)} />
      <Scroll>
        <div data-playlist-loading={tracks === null || undefined} className="mt-2 flex flex-col gap-0.5">
          {tracks === null ? (
            <Loading />
          ) : tracks.length === 0 ? (
            <p className="py-6 text-center text-[0.9rem] font-bold text-white/55">Aucun titre à afficher.</p>
          ) : (
            tracks.map((t, i) => (
              <PlaylistTrack key={`${i}-${t.videoId}`} track={t} index={i} current={currentId === t.videoId} playing={playing && currentId === t.videoId} launch={launch} onPlay={onPlay} />
            ))
          )}
        </div>
      </Scroll>
    </>
  );
});

/** Fiche d'artiste ouverte, avec tous ses titres une fois lus, et l'artiste d'où l'on vient. */
type ArtistView = {
  id: string;
  preview: Artist;
  page: ArtistPage | null;
  songs: Track[] | null;
};
type AlbumView = { id: string; preview: Album; page: AlbumPage | null };
type ListView = { list: Playlist; tracks: Track[] | null };

/** Ce qu'affiche le panneau : vue, et la fiche ouverte par-dessus s'il y en a une. */
type Screen = { view: View; detail: ListView | null; artist: ArtistView | null; album: AlbumView | null };
/** Écran gardé dans l'historique : `key` (son contenu), défilement et rang de l'élément choisi. */
type Snapshot = Screen & { key: string; scroll: number; focus: number };
/** Crans de Retour gardés au plus. */
const HISTORY_MAX = 30;

/** Clé du contenu affiché (fondus, historique). */
function screenKey({ view, detail, artist, album }: Screen): string {
  if (view === "search" && album) return `album-${album.id}`;
  if (view === "search" && artist) return `artist-${artist.id}`;
  if (view === "lists" && detail) return `list-${detail.list.id}`;
  return view;
}

/** Titres montrés avant « Voir tous les titres ». */
const ARTIST_TOP = 10;

/**
 * Fiche d'artiste : en-tête (photo, auditeurs, radio), ses titres (tous, pas seulement les cinq
 * populaires), puis chaque carrousel de YouTube Music (albums, singles, vidéos, playlists,
 * artistes proches) et sa présentation. Un pont plus ancien ne donne que les cinq titres.
 */
function ArtistDetail({ artist, current, onPlay, onRadio, onCard }: { artist: ArtistView; current: MusicState["now"]; onPlay: (t: Track, list?: string, index?: number) => void; onRadio: (t: Track) => void; onCard: (c: ArtistCard) => void }) {
  const page = artist.page;
  const [all, setAll] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const top = page?.tracks ?? null;
  // tous les titres dès qu'ils sont là (les cinq populaires en tête, comme YouTube Music)
  const songs = artist.songs && artist.songs.length > (top?.length ?? 0) ? artist.songs : top;
  const list = page?.songsId && songs === artist.songs ? page.songsId.replace(/^VL/, "") : undefined;
  const shown = songs ? (all ? songs : songs.slice(0, ARTIST_TOP)) : null;
  const playing = (id: string) => current?.source === "youtube" && current.id === id;
  return (
    <>
      {/* le gros bouton lance le titre le plus populaire, puis la radio qui en découle : la musique ne s'arrête pas au bout d'un titre */}
      <DetailHeader image={page?.thumbnail ?? artist.preview.thumbnail} round title={page?.name || artist.preview.name} subtitle={page?.subtitle || artist.preview.subtitle} playLabel="Lancer la radio à partir du titre populaire" onPlay={top?.[0] ? () => onRadio(top[0]) : undefined} />
      <Scroll>
        <div className="mt-2 flex flex-col gap-0.5">
          {shown === null ? (
            <Loading />
          ) : shown.length === 0 ? (
            <p className="py-6 text-center text-[0.9rem] font-bold text-white/55">Aucun titre à afficher.</p>
          ) : (
            <>
              <ShelfTitle title="Titres" count={songs && songs.length > ARTIST_TOP ? songs.length : undefined} />
              {shown.map((t, i) => (
                <TrackRow key={t.videoId} videoId={t.videoId} index={i} title={t.title} artist={t.album ?? t.artist} duration={t.duration} thumbnail={t.thumbnail} current={playing(t.videoId)} playing={!!current?.playing} onClick={() => onPlay(t, list, list ? i : undefined)} />
              ))}
              {songs && songs.length > ARTIST_TOP && (
                <motion.button
                  type="button"
                  data-focusable
                  whileTap={{ scale: 0.97 }}
                  onClick={() => {
                    sound.play("toggle");
                    setAll((v) => !v);
                  }}
                  className="ibox-focusable mt-1 h-10 w-full rounded-2xl bg-white/8 text-[0.85rem] font-bold text-white/80 transition-colors [--ring-radius:1rem] hover:bg-white/14"
                >
                  {all ? "Réduire la liste" : `Voir les ${songs.length} titres`}
                </motion.button>
              )}
            </>
          )}
        </div>
        {(page?.sections ?? []).map((s, i) => (
          <ArtistShelf key={`${s.title}-${i}`} index={i} title={s.title} items={s.items} current={current} onCard={onCard} />
        ))}
        {page?.about && (
          <section className="mt-5">
            <ShelfTitle title="À propos" />
            <p className={`whitespace-pre-line text-[0.85rem] leading-relaxed font-bold text-white/65 ${aboutOpen ? "" : "line-clamp-4"}`}>{page.about}</p>
            <motion.button
              type="button"
              data-focusable
              whileTap={{ scale: 0.95 }}
              onClick={() => {
                sound.play("toggle");
                setAboutOpen((v) => !v);
              }}
              className="ibox-focusable mt-1 h-9 rounded-full px-3 text-[0.82rem] font-bold text-white/75 transition-colors [--ring-radius:999px] hover:bg-white/10"
            >
              {aboutOpen ? "Réduire" : "Lire la suite"}
            </motion.button>
          </section>
        )}
      </Scroll>
    </>
  );
}

function ShelfTitle({ title, count }: { title: string; count?: number }) {
  return (
    <h3 className="mt-1 mb-1.5 flex items-baseline gap-2 px-1 font-display text-[1rem] font-semibold">
      {title}
      {count !== undefined && <span className="text-[0.78rem] font-bold text-white/45 tabular-nums">{count}</span>}
    </h3>
  );
}

/** Un carrousel de la fiche d'artiste : une rangée de cartes qui défile de côté. */
function ArtistShelf({ title, items, index, current, onCard }: { title: string; items: ArtistCard[]; index: number; current: MusicState["now"]; onCard: (c: ArtistCard) => void }) {
  return (
    <section className="mt-5">
      <ShelfTitle title={title} />
      {/* la marge intérieure laisse la place à l'anneau de focus */}
      <div data-nav-group={`artist-shelf-${index}`} className="-mx-2 flex gap-3 overflow-x-auto px-2 py-2 [scrollbar-width:none]">
        {items.map((c, i) => (
          <ShelfCard key={`${c.kind}-${c.id}`} card={c} index={i} current={c.kind === "video" && current?.id === c.id} onClick={() => onCard(c)} />
        ))}
      </div>
    </section>
  );
}

function ShelfCard({ card, index, current, onClick }: { card: ArtistCard; index: number; current: boolean; onClick: () => void }) {
  const wide = card.kind === "video";
  const round = card.kind === "artist";
  // un album : son année (et son type) plutôt que la ligne complète de YouTube Music
  const sub = card.kind === "album" ? [card.type, card.year].filter(Boolean).join(" • ") || card.subtitle : card.subtitle;
  return (
    <motion.button
      type="button"
      data-focusable
      onClick={() => {
        sound.play("select");
        onClick();
      }}
      {...rise(index)}
      whileTap={{ scale: 0.96 }}
      className={`ibox-focusable flex flex-none flex-col gap-2 rounded-2xl p-1.5 text-left transition-colors [--ring-radius:1rem] hover:bg-white/10 ${wide ? "w-52" : "w-32"} ${current ? "bg-white/12" : ""}`}
    >
      <div className={`w-full overflow-hidden ring-1 ring-white/10 ${wide ? "aspect-video rounded-xl" : round ? "aspect-square rounded-full" : "aspect-square rounded-xl"}`}>
        <Thumb src={card.thumbnail} fill />
      </div>
      <div className={`min-w-0 px-0.5 ${round ? "text-center" : ""}`}>
        <div className="line-clamp-2 text-[0.82rem] leading-snug font-bold">{card.title}</div>
        {sub && <div className="truncate text-[0.72rem] font-bold text-white/50">{sub}</div>}
      </div>
    </motion.button>
  );
}

/** « EP • Daft Punk • 2001 » : ce qui distingue un album dans une liste. */
function albumLine(a: { artist: string; year: string | null; type?: string | null }): string {
  return [a.type, a.artist, a.year].filter(Boolean).join(" • ");
}

function AlbumDetail({ album, current, onPlay }: { album: { preview: Album; page: AlbumPage | null }; current: MusicState["now"]; onPlay: PlayItem }) {
  const page = album.page;
  const tracks = page?.tracks ?? null;
  const list = page?.playlistId ?? undefined;
  // dans la liste de lecture de l'album quand on la connaît : la suite s'enchaîne dans l'ordre
  const playAt = (i: number) => {
    const t = tracks?.[i];
    if (list) onPlay({ videoId: t?.videoId, playlistId: list, index: i }, { playlistId: list, title: page?.title || album.preview.title, subtitle: page?.artist || album.preview.artist, thumbnail: page?.thumbnail ?? album.preview.thumbnail });
    else if (t) onPlay({ videoId: t.videoId });
  };
  return (
    <>
      <DetailHeader image={page?.thumbnail ?? album.preview.thumbnail} title={page?.title || album.preview.title} subtitle={albumLine(page ? { ...page, type: album.preview.type } : album.preview)} playLabel="Lire l’album" onPlay={list || tracks?.[0] ? () => playAt(0) : undefined} />
      <Scroll>
        <div className="mt-2 flex flex-col gap-0.5">
          {tracks === null ? (
            <Loading />
          ) : tracks.length === 0 ? (
            <p className="py-6 text-center text-[0.9rem] font-bold text-white/55">Aucun titre à afficher.</p>
          ) : (
            tracks.map((t, i) => <TrackRow key={t.videoId} videoId={t.videoId} index={i} title={t.title} artist={t.artist} artists={t.artists} duration={t.duration} thumbnail={t.thumbnail} current={current?.source === "youtube" && current.id === t.videoId} playing={!!current?.playing} onClick={() => playAt(i)} />)
          )}
        </div>
      </Scroll>
    </>
  );
}

/** Lecture automatique : une flèche qui repart en boucle vers l'avant. */
function AutoplayGlyph({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 12a8 8 0 0 1 14.3-4.9" />
      <path d="M19 3v4.5h-4.5" />
      <path d="M10 9.5v5l4-2.5z" fill="currentColor" />
      <path d="M20 12a8 8 0 0 1-14.3 4.9" opacity="0.4" />
    </svg>
  );
}

// ——— Fondus entre les titres ———

/** Deux courbes qui se croisent : un titre arrive (trait plein), l'autre s'efface (trait léger). */
function FadeGlyph({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 6c7 0 11 12 18 12" opacity="0.4" />
      <path d="M3 18c7 0 11-12 18-12" />
    </svg>
  );
}

/** Durée d'un fondu en clair. `own` : réglage d'une transition (null : elle suit le réglage général). */
function fadeText(value: number | null, own?: boolean): string {
  return value === null ? "Par défaut" : value === 0 ? (own ? "Aucun" : "Désactivé") : `${value} s`;
}

/**
 * Réglage d'une durée de fondu : gauche / droite au clavier et à la manette, − et + à la souris.
 * Général : de « Désactivé » à 12 s. Transition (`own`) : « Par défaut », « Aucun », puis 1 à 12 s.
 */
function FadeStepper({ value, own, label, autoFocus, onChange }: { value: number | null; own?: boolean; label: string; autoFocus?: boolean; onChange: (v: number | null) => void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (autoFocus) box.current?.focus();
  }, [autoFocus]);
  const step = (dir: 1 | -1) => {
    const next = stepFade(value, dir, own);
    if (next === value) return;
    sound.play("toggle");
    onChange(next);
  };
  const side = (dir: 1 | -1, text: string, off: boolean) => (
    <button
      type="button"
      tabIndex={-1}
      aria-label={text}
      title={text}
      disabled={off}
      onClick={() => step(dir)}
      className="grid size-8 flex-none place-items-center rounded-full text-white/70 transition-[background-color,color,transform] duration-150 hover:bg-white/14 hover:text-white active:scale-90 disabled:pointer-events-none disabled:text-white/20"
    >
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" aria-hidden="true">
        <path d={dir < 0 ? "M5 12h14" : "M5 12h14M12 5v14"} />
      </svg>
    </button>
  );
  return (
    <div
      ref={box}
      role="spinbutton"
      tabIndex={0}
      data-focusable
      data-nav-capture="x"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={FADE_MAX_S}
      aria-valuenow={value ?? undefined}
      onKeyDown={(e) => {
        const dir = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
        if (!dir) return;
        e.preventDefault();
        e.stopPropagation();
        step(dir);
      }}
      className="ibox-focusable flex flex-none items-center rounded-full bg-white/10 p-1 [--ring-radius:999px]"
    >
      {side(-1, "Raccourcir le fondu", value === (own ? null : 0))}
      <span className={`w-[5.6rem] text-center text-[0.84rem] font-bold tabular-nums ${value ? "text-white" : "text-white/60"}`}>{fadeText(value, own)}</span>
      {side(1, "Allonger le fondu", value === FADE_MAX_S)}
    </div>
  );
}

function QueueList({ items, current, fade, fadeOld, autoplay, onAutoplay, onFade, onPlay, onRadio }: { items: QueueItem[]; current: MusicState["now"]; fade: FadeSettings; fadeOld: boolean; autoplay: boolean | null; onAutoplay: (on: boolean) => void; onFade: (next: FadeSettings) => void; onPlay: (q: QueueItem) => void; onRadio?: () => void }) {
  /** Titre dont on règle la transition (celle qui mène à lui). */
  const [editing, setEditing] = useState<string | null>(null);
  const shown = editing !== null && items.some((q) => q.videoId === editing) ? editing : null;
  // Retour : referme le réglage ouvert et rend le focus à sa pastille
  useEffect(() => {
    if (!shown) return;
    return input.onBack(() => {
      setEditing(null);
      document.querySelector<HTMLElement>(`[data-fade-chip="${CSS.escape(shown)}"]`)?.focus();
      return true;
    });
  }, [shown]);
  // fondu général : le titre qui finit s'efface, le suivant arrive
  const general = (
    <div className="flex items-center gap-3 rounded-2xl bg-white/6 p-2">
      <span className="grid size-11 flex-none place-items-center rounded-xl bg-white/8 text-white/75">
        <FadeGlyph size={20} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[0.9rem] font-bold">Fondu entre les titres</span>
        {fadeOld && (
          <span className="block text-[0.78rem] font-bold text-white/55">
            Mettez à jour le plugin Music in the Box (Paramètres › Plugins) pour régler les fondus.
          </span>
        )}
      </span>
      {!fadeOld && <FadeStepper value={fade.seconds} label="Fondu entre les titres" onChange={(v) => onFade({ ...fade, seconds: v ?? 0 })} />}
    </div>
  );
  // radio du titre en cours : YouTube Music compose une suite sans fin de titres proches
  const radio = onRadio && (
    <motion.button
      type="button"
      data-focusable
      data-autofocus={!items.length || undefined}
      whileTap={{ scale: 0.97 }}
      onClick={onRadio}
      title="Remplace la file d’attente"
      className="ibox-focusable tone-green flex w-full items-center gap-3 rounded-2xl bg-[color-mix(in_srgb,var(--tone)_26%,transparent)] p-2 pr-4 text-left shadow-[inset_0_-3px_0_color-mix(in_srgb,var(--tone)_40%,transparent)] transition-colors [--ring-radius:1rem] hover:bg-[color-mix(in_srgb,var(--tone)_38%,transparent)]"
    >
      <span className="grid size-11 flex-none place-items-center rounded-xl bg-white/12">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="2.2" fill="currentColor" />
          <path d="M7.8 16.2a6 6 0 0 1 0-8.4M16.2 7.8a6 6 0 0 1 0 8.4M4.9 19.1a10 10 0 0 1 0-14.2M19.1 4.9a10 10 0 0 1 0 14.2" />
        </svg>
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[0.9rem] font-bold">Radio de ce titre</span>
      </span>
    </motion.button>
  );
  return (
    <Scroll>
      <div className="flex flex-col gap-0.5">
        {general}
        {autoplay !== null && (
          <div className="flex items-center gap-3 rounded-2xl bg-white/6 p-2 pr-3">
            <span className="grid size-11 flex-none place-items-center rounded-xl bg-white/8 text-white/75">
              <AutoplayGlyph />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[0.9rem] font-bold">Lecture automatique</span>
            </span>
            <Switch checked={autoplay} onChange={onAutoplay} label="Lecture automatique" />
          </div>
        )}
        {radio}
        {items.length === 0 ? (
          <p className="py-8 text-center text-[0.9rem] font-bold text-white/55">Rien à suivre pour l’instant.</p>
        ) : (
          items.map((q, i) => {
            // la transition qui mène à ce titre part de celui qui le précède dans la file
            const from = i === 0 ? current?.id : items[i - 1].videoId;
            const own = from ? transitionFade(fade, from, q.videoId) : null;
            const open = shown === q.videoId;
            // la suite automatique commence ici : une ligne la sépare de la file
            const autoStart = q.auto && (i === 0 || !items[i - 1].auto);
            return (
              // un même titre peut figurer deux fois dans la file du lecteur
              <div key={q.queueIndex != null ? `${q.queueIndex}-${q.videoId}` : q.videoId}>
                {autoStart && (
                  <div className="mt-3 mb-1 flex items-center gap-2 px-2 text-[0.75rem] font-extrabold text-white/45">
                    <AutoplayGlyph size={14} />
                    Lecture automatique
                  </div>
                )}
                <div className="flex items-center gap-1">
                  <Row index={i} first={i === 0 && !radio} title={q.title} artist={q.artist} artists={q.artists} duration={q.duration} thumbnail={q.thumbnail} current={current?.id === q.videoId} onClick={() => onPlay(q)} />
                  {from && !fadeOld && (
                    <motion.button
                      type="button"
                      data-focusable
                      data-fade-chip={q.videoId}
                      aria-label="Fondu avant ce titre"
                      aria-expanded={open}
                      title="Fondu avant ce titre"
                      whileTap={{ scale: 0.9 }}
                      onClick={() => {
                        sound.play("select");
                        setEditing(open ? null : q.videoId);
                      }}
                      className={`ibox-focusable flex h-9 flex-none items-center gap-1.5 rounded-full px-2.5 text-[0.75rem] font-bold tabular-nums transition-colors [--ring-radius:999px] ${own !== null ? "bg-[color-mix(in_srgb,var(--accent)_30%,transparent)] text-[var(--accent)]" : open ? "bg-white/14 text-white" : "text-white/35 hover:bg-white/10 hover:text-white"}`}
                    >
                      <FadeGlyph size={16} />
                      {own !== null && <span>{fadeText(own, true)}</span>}
                    </motion.button>
                  )}
                </div>
                <AnimatePresence initial={false}>
                  {open && from && (
                    <motion.div
                      key="fade"
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: "auto" }}
                      exit={{ opacity: 0, height: 0 }}
                      transition={reduced() ? { duration: 0 } : TWEEN.fast}
                      // la marge intérieure laisse la place à l'anneau de focus
                      className="-mx-2 overflow-hidden px-2"
                    >
                      <div className="my-2 ml-14 flex items-center gap-3 rounded-2xl bg-white/6 py-1.5 pr-1.5 pl-3.5">
                        <span className="min-w-0 flex-1 truncate text-[0.82rem] font-bold text-white/75">Fondu avant ce titre</span>
                        <FadeStepper own autoFocus value={own} label="Fondu avant ce titre" onChange={(v) => onFade(setTransitionFade(fade, from, q.videoId, v))} />
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            );
          })
        )}
      </div>
    </Scroll>
  );
}

/**
 * Paroles du titre en cours. Quand YouTube Music donne l'instant de chaque ligne, elles sont
 * synchronisées : la ligne chantée grandit et s'éclaire, les autres s'estompent, et un clic
 * sur une ligne y amène la lecture. Sinon (clips, certains titres), le texte défile à un
 * rythme estimé. Dans les deux cas, dès qu'on fait défiler soi-même, le suivi attend.
 */
function LyricsView({ entry, hasTrack, trackKey, durationMs, live, onSeek }: { entry: LyricsEntry | undefined; hasTrack: boolean; trackKey: string; durationMs: number; live: () => number; onSeek: (ms: number) => void }) {
  if (!hasTrack) return <LyricsNote title="Aucun titre en cours" body="Lancez un titre sur YouTube Music : ses paroles s’afficheront ici." />;
  if (entry === undefined) return <Loading />;
  if (entry === "old") return <LyricsNote title="Paroles indisponibles" body="Mettez à jour le plugin Music in the Box (Paramètres › Plugins) pour afficher les paroles." />;
  if (entry === "error") return <LyricsNote title="Paroles indisponibles" body="YouTube Music n’a pas répondu. Réessayez dans un instant." />;
  if (!entry) return <LyricsNote title="Pas de paroles pour ce titre" body="YouTube Music n’en propose pas : c’est souvent le cas des morceaux instrumentaux." />;
  return <LyricsScroller key={trackKey} lyrics={entry} durationMs={durationMs} live={live} onSeek={onSeek} />;
}

/** Durée pendant laquelle le suivi attend après un défilement à la main (ms). */
const LYRICS_HOLD_MS = 8000;
/** Place de la ligne chantée dans la hauteur de la zone (0 : en haut, 1 : en bas). */
const LYRICS_FOCUS = 0.36;

function LyricsScroller({ lyrics, durationMs, live, onSeek }: { lyrics: Lyrics; durationMs: number; live: () => number; onSeek: (ms: number) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const lines = useRef<(HTMLElement | null)[]>([]);
  const hold = useRef(0);
  const shownLine = useRef(-2);
  const times = lyricsSynced(lyrics) ? lyrics.times : null;
  /** Ligne chantée (synchronisées seulement) ; -1 pendant l'introduction. */
  const [active, setActive] = useState(-1);
  /** Suivi en attente : on a fait défiler à la main. */
  const [paused, setPaused] = useState(false);

  useAnimationFrame(() => {
    const el = box.current;
    if (!el) return;
    const now = live();
    if (times) {
      const i = lyricsLineAt(times, now);
      if (i !== shownLine.current) {
        shownLine.current = i;
        setActive(i);
      }
    }
    if (Date.now() < hold.current) return;
    if (paused) setPaused(false);
    const max = el.scrollHeight - el.clientHeight;
    if (max <= 0) return;
    let target: number;
    if (times) {
      // la ligne chantée vient se placer un peu au-dessus du milieu
      const line = lines.current[shownLine.current];
      target = line ? line.offsetTop + line.offsetHeight / 2 - el.clientHeight * LYRICS_FOCUS : 0;
    } else target = max * lyricsProgress(now, durationMs);
    const d = Math.max(0, Math.min(max, target)) - el.scrollTop;
    if (Math.abs(d) < 0.5) return;
    el.scrollTop += reduced() ? d : d * (times ? 0.11 : 0.05);
  });

  const pause = () => {
    hold.current = Date.now() + LYRICS_HOLD_MS;
    setPaused(true);
  };
  const resume = () => {
    hold.current = 0;
    setPaused(false);
  };
  const onKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const dir = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    const el = box.current;
    if (!dir || !el) return;
    e.preventDefault();
    e.stopPropagation();
    const max = el.scrollHeight - el.clientHeight;
    // arrivé au bout (ou texte court) : la navigation reprend la main, vers les onglets
    if (max <= 0 || (dir < 0 && el.scrollTop <= 0) || (dir > 0 && el.scrollTop >= max - 1)) {
      input.move(dir < 0 ? "up" : "down");
      return;
    }
    pause();
    el.scrollBy({ top: dir * 96, behavior: reduced() ? "instant" : "smooth" });
  };

  const fade = "linear-gradient(180deg, transparent, #000 9%, #000 86%, transparent)";
  const calm = reduced();
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={box}
        tabIndex={0}
        data-focusable
        data-autofocus
        data-nav-capture="y"
        role="document"
        aria-label="Paroles"
        onKeyDown={onKey}
        onWheel={pause}
        onPointerDown={pause}
        className="ibox-focusable relative -mx-2 min-h-0 flex-1 overflow-y-auto rounded-2xl px-5 text-center outline-none [--ring-radius:1rem] [scrollbar-width:none]"
        style={{ maskImage: fade, WebkitMaskImage: fade }}
      >
        {/* marges hautes et basses : la première et la dernière ligne peuvent venir à la place de lecture */}
        <div aria-hidden="true" className={times ? "h-[28%]" : "h-6"} />
        {/* texte venu de YouTube Music : jamais traduit par iBox */}
        <motion.div data-no-i18n initial={calm ? false : { opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={TWEEN.base} className={`flex flex-col ${times ? "gap-3.5" : "gap-1.5"}`}>
          {lyrics.lines.map((line, i) => {
            if (!times) return line ? <p key={i} className="font-display text-[1.12rem] leading-snug font-semibold text-white/90">{line}</p> : <span key={i} aria-hidden="true" className="h-4" />;
            const state = i === active ? "active" : i < active ? "past" : i === active + 1 ? "next" : "later";
            return (
              <p
                key={i}
                ref={(el) => {
                  lines.current[i] = el;
                }}
                data-state={state}
                aria-current={state === "active" || undefined}
                title="Aller à cette ligne"
                // un clic amène la lecture au début de la ligne, et le suivi reprend
                onClick={() => {
                  sound.play("select");
                  resume();
                  onSeek(times[i]);
                }}
                className={`ibox-lyric cursor-pointer font-display text-[1.22rem] leading-snug font-semibold ${calm ? "" : "ibox-lyric-motion"}`}
              >
                {line || "♪"}
              </p>
            );
          })}
        </motion.div>
        <p className="mt-8 text-[0.72rem] font-bold text-white/40">
          {lyrics.source && <span data-no-i18n>{lyrics.source}</span>}
          {!times && <span className="block">Paroles non synchronisées pour ce titre : le défilement est estimé.</span>}
        </p>
        <div aria-hidden="true" className={times ? "h-[52%]" : "h-6"} />
      </div>
      {/* on a fait défiler à la main : un appui pour revenir à la ligne chantée */}
      <AnimatePresence>
        {paused && (
          <motion.button
            type="button"
            data-focusable
            initial={{ opacity: 0, y: 8, scale: 0.94 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 6, transition: TWEEN.exit }}
            transition={{ ...SPRING.snappy, opacity: TWEEN.fast }}
            onClick={() => {
              sound.play("select");
              resume();
            }}
            className="ibox-focusable tone-blue absolute bottom-2 left-1/2 flex h-9 -translate-x-1/2 items-center gap-2 rounded-full bg-[color-mix(in_srgb,var(--tone)_60%,rgba(20,24,40,0.9))] px-4 text-[0.82rem] font-bold shadow-[0_10px_24px_-10px_rgba(0,0,0,0.7)] [--ring-radius:999px]"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 5v14M6 13l6 6 6-6" />
            </svg>
            Reprendre le suivi
          </motion.button>
        )}
      </AnimatePresence>
      {/* états des lignes synchronisées : la ligne chantée grandit et s'éclaire, les autres s'estompent */}
      <style>{`
        .ibox-lyric { opacity: .34; transform: scale(.94); transform-origin: 50% 50%; color: #fff; }
        .ibox-lyric[data-state="next"] { opacity: .62; }
        .ibox-lyric[data-state="later"] { opacity: .44; }
        .ibox-lyric[data-state="active"] { opacity: 1; transform: scale(1.06); text-shadow: 0 0 26px rgba(255,255,255,.34); }
        .ibox-lyric:hover { opacity: .9; }
        .ibox-lyric-motion { transition: opacity var(--dur-slow, 480ms) var(--ease-out-soft, cubic-bezier(.22,1,.36,1)), transform var(--dur-spring, 520ms) var(--ease-spring, cubic-bezier(.22,1,.36,1)), text-shadow var(--dur-slow, 480ms) ease-out; will-change: transform, opacity; }
      `}</style>
    </div>
  );
}

function LyricsNote({ title, body }: { title: string; body: string }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
      <div className="font-display text-[1.1rem] font-semibold">{title}</div>
      <p className="text-[0.88rem] font-bold text-white/55">{body}</p>
    </div>
  );
}

const SEARCH_TABS: { value: SearchKind; label: string; tone: string; icon: ReactNode }[] = [
  {
    value: "songs",
    label: "Titres",
    tone: "tone-orange",
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M9 18V5l12-2v13" />
        <circle cx="6" cy="18" r="3" />
        <circle cx="18" cy="16" r="3" />
      </svg>
    ),
  },
  {
    value: "videos",
    label: "Vidéos",
    tone: "tone-red",
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="2.5" y="5" width="19" height="14" rx="4" />
        <path d="M10 9.3v5.4l4.6-2.7z" fill="currentColor" />
      </svg>
    ),
  },
  {
    value: "artists",
    label: "Artistes",
    tone: "tone-pink",
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="12" cy="8" r="4" />
        <path d="M4 21a8 8 0 0 1 16 0" />
      </svg>
    ),
  },
  {
    value: "albums",
    label: "Albums",
    tone: "tone-purple",
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="12" cy="12" r="9" />
        <circle cx="12" cy="12" r="2.5" />
      </svg>
    ),
  },
];

type SearchState = { query: string; kind: SearchKind; songs: Track[] | null; videos: Track[] | null; artists: Artist[] | null; albums: Album[] | null; loading: boolean; failed?: Record<SearchKind, { status: "fulfilled" | "rejected" }> };

/** Recherche : titres, vidéos (sons de fans, extraits, remix…), artistes ou albums (onglets en icônes). Clavier virtuel d'iBox à la manette. */
function Search({ search, current, onQuery, onKind, onSubmit, onPlay, onArtist, onAlbum }: {
  search: SearchState;
  current: MusicState["now"];
  onQuery: (q: string) => void;
  onKind: (k: SearchKind) => void;
  onSubmit: () => void;
  onPlay: (t: Track) => void;
  onArtist: (a: Artist) => void;
  onAlbum: (a: Album) => void;
}) {
  const [recent, setRecent] = useState<string[]>(readRecent);
  const remember = () => search.query.trim() && setRecent(saveRecent(search.query.trim()));
  const list = search[search.kind];
  return (
    <>
      {/* le champ a toute la largeur (on voit ce qu'on écrit), les filtres passent dessous */}
      <div className="flex flex-col gap-2">
        <label className="flex h-12 w-full min-w-0 items-center gap-3 rounded-2xl bg-white/10 px-4 transition-colors focus-within:bg-white/16">
          <Icon name="search" size="1.1rem" className="flex-none text-white/60" />
          <span className="sr-only">Rechercher un titre, une vidéo, un artiste ou un album</span>
          <input
            data-focusable
            data-autofocus
            value={search.query}
            onChange={(e) => onQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                remember();
                onSubmit();
              }
            }}
            placeholder="Titre, vidéo, artiste, album…"
            className="ibox-focusable h-full min-w-0 flex-1 bg-transparent text-[0.95rem] font-bold text-white outline-none placeholder:text-white/40"
          />
          {search.loading && <span className="size-4 flex-none animate-spin rounded-full border-2 border-white/25 border-t-white" aria-label="Recherche…" />}
        </label>
        <IconTabs<SearchKind> wide value={search.kind} onChange={onKind} items={SEARCH_TABS} />
      </div>
      <Scroll>
        {list === null ? (
          recent.length > 0 && (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <span className="text-white/40" title="Recherches récentes" aria-label="Recherches récentes">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
                  <path d="M3 3v5h5M12 7v5l3 2" />
                </svg>
              </span>
              {recent.map((r, i) => (
                <motion.button key={r} type="button" data-focusable {...rise(i)} whileTap={{ scale: 0.94 }} onClick={() => onQuery(r)} className="ibox-focusable h-9 rounded-full bg-white/10 px-4 text-[0.85rem] font-bold [--ring-radius:999px] hover:bg-white/20">
                  {r}
                </motion.button>
              ))}
            </div>
          )
        ) : !search.loading && search.failed?.[search.kind]?.status === "rejected" ? (
          <div className="grid justify-items-center gap-2 py-8 text-center" role="status">
            <p>Recherche indisponible.</p>
            <button type="button" data-focusable className="ibox-focusable ibox-btn ibox-btn-primary rounded-full px-4 py-2" onClick={onSubmit}>Réessayer</button>
          </div>
        ) : list.length === 0 && !search.loading ? (
          <p className="py-8 text-center text-[0.9rem] font-bold text-white/55">Aucun résultat.</p>
        ) : (
          <AnimatePresence mode="wait" initial={false}>
            <motion.div key={search.kind} initial={{ opacity: 0, x: search.kind === "songs" ? -16 : 16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.2, ease: EASE }} className="mt-1 flex flex-col gap-0.5">
              {search.kind === "songs" || search.kind === "videos"
                ? (search[search.kind] ?? []).map((t, i) => (
                    <TrackRow
                      key={t.videoId}
                      videoId={t.videoId}
                      index={i}
                      title={t.title}
                      artist={t.artist}
                      artists={t.artists}
                      duration={t.duration}
                      thumbnail={t.thumbnail}
                      current={current?.id === t.videoId}
                      playing={!!current?.playing}
                      onClick={() => {
                        remember();
                        onPlay(t);
                      }}
                    />
                  ))
                : search.kind === "albums"
                  ? (search.albums ?? []).map((a, i) => (
                      <Row
                        key={a.id}
                        index={i}
                        title={a.title}
                        artist={albumLine(a)}
                        thumbnail={a.thumbnail}
                        onClick={() => {
                          remember();
                          onAlbum(a);
                        }}
                      />
                    ))
                  : (search.artists ?? []).map((a, i) => (
                    <Row
                      key={a.id}
                      index={i}
                      round
                      title={a.name}
                      artist={a.subtitle}
                      thumbnail={a.thumbnail}
                      onClick={() => {
                        remember();
                        onArtist(a);
                      }}
                    />
                  ))}
            </motion.div>
          </AnimatePresence>
        )}
      </Scroll>
    </>
  );
}

function Equalizer({ playing }: { playing: boolean }) {
  return (
    <div aria-hidden="true" className="flex h-3.5 flex-none items-end gap-[2px] text-[var(--ibox-sky)]">
      {[0.6, 1, 0.4, 0.8].map((h, i) => (
        <motion.span
          key={i}
          className="block w-[3px] origin-bottom rounded-sm bg-current"
          style={{ height: `${h * 100}%` }}
          animate={playing ? { scaleY: [0.35, 1, 0.35] } : { scaleY: 0.35 }}
          transition={playing ? { duration: 0.9, repeat: Infinity, ease: "easeInOut", delay: i * 0.15 } : { duration: 0.3 }}
        />
      ))}
    </div>
  );
}

function Loading({ grid }: { grid?: boolean }) {
  return (
    <div className={grid ? "grid grid-cols-2 gap-3" : "flex flex-col gap-2 pt-1"} aria-label="Chargement…">
      {Array.from({ length: 6 }, (_, i) => (
        <motion.div key={i} className={`rounded-2xl bg-white/8 ${grid ? "aspect-[4/5]" : "h-[60px]"}`} animate={{ opacity: [0.5, 1, 0.5] }} transition={{ duration: 1.4, repeat: Infinity, delay: i * 0.1 }} />
      ))}
    </div>
  );
}

/**
 * Rien ne joue. Compte YouTube Music connu : démarrage rapide, une pression suffit pour
 * relancer ses titres aimés ou ce qu'on écoutait la dernière fois. Sinon : la connexion.
 */
function Empty({ youtube, loading, launches, onPlay }: { youtube: boolean; loading: boolean; launches: Launch[]; onPlay: (l: Launch) => void }) {
  if (loading || !youtube) {
    return (
      <div className="mt-4 flex flex-col items-center gap-3 rounded-2xl bg-white/6 px-4 py-6 text-center">
        <div className="font-display text-[1.1rem] font-semibold">{loading ? "Chargement…" : "Aucune musique en cours"}</div>
        {!loading && (
          <button type="button" data-focusable data-autofocus onClick={() => void music.connect()} className="ibox-focusable ibox-btn ibox-btn-primary h-11 rounded-full px-5 text-[0.92rem] font-bold [--ring-radius:999px] active:scale-95">
            Connecter YouTube Music
          </button>
        )}
      </div>
    );
  }
  const liked: Launch = { playlistId: LIKED_ID, title: "Titres aimés", subtitle: "Tout ce que vous avez aimé, à la suite", thumbnail: null };
  return (
    <div className="mt-3 flex flex-col gap-1.5" data-nav-group="music-quickstart">
      <div className="px-1 pb-1">
        <div className="font-display text-[1.15rem] font-semibold">Que voulez-vous écouter ?</div>
        <div className="text-[0.8rem] font-bold text-white/50">Aucune musique en cours</div>
      </div>
      {[liked, ...launches.filter((l) => l.playlistId !== LIKED_ID)].map((l, i) => (
        <motion.button
          key={l.playlistId}
          type="button"
          data-focusable
          data-autofocus={i === 0 || undefined}
          {...rise(i)}
          whileTap={{ scale: 0.97 }}
          onClick={() => onPlay(l)}
          className="ibox-focusable group flex w-full items-center gap-3 rounded-2xl bg-white/8 p-2 pr-3 text-left transition-colors [--ring-radius:1rem] hover:bg-white/14"
        >
          {i === 0 ? (
            <span className="tone-pink grid size-12 flex-none place-items-center rounded-xl bg-[color-mix(in_srgb,var(--tone)_45%,transparent)] shadow-[inset_0_-3px_0_color-mix(in_srgb,var(--tone)_50%,transparent)]">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="#ffd0e2" stroke="#ffd0e2" strokeWidth="2" strokeLinejoin="round" aria-hidden="true">
                <path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1.1L12 21l7.8-7.6 1-1.1a5.5 5.5 0 0 0 0-7.7z" />
              </svg>
            </span>
          ) : (
            <Thumb src={l.thumbnail} size={48} />
          )}
          <span className="min-w-0 flex-1">
            {/* le nom d'une playlist ou d'un album vient de YouTube Music : jamais traduit */}
            <span data-no-i18n={i > 0 || undefined} className="block truncate text-[0.92rem] font-bold">{l.title}</span>
            {i === 0 || !l.subtitle ? (
              <span className="block truncate text-[0.78rem] font-bold text-white/50">{i === 0 ? l.subtitle : "Écouté récemment"}</span>
            ) : (
              <span data-no-i18n className="block truncate text-[0.78rem] font-bold text-white/50">{l.subtitle}</span>
            )}
          </span>
          <span className="grid size-9 flex-none place-items-center rounded-full bg-white/10 transition-colors group-hover:bg-white/20">
            <Icon name="play" size="0.95rem" />
          </span>
        </motion.button>
      ))}
      <button type="button" data-focusable onClick={() => void music.connect()} className="ibox-focusable mt-1 h-9 self-center rounded-full px-4 text-[0.8rem] font-bold text-white/55 [--ring-radius:999px] hover:bg-white/10 hover:text-white">
        Ouvrir YouTube Music
      </button>
    </div>
  );
}

/**
 * Barre de progression animée à chaque image : la position est recalculée 60 fois par
 * seconde et lissée (les petites corrections du lecteur ne font plus sauter la barre ;
 * un vrai saut, nouveau titre ou déplacement, est suivi aussitôt). Rien n'est re-rendu par
 * React : la barre, le curseur et le temps sont écrits directement.
 */
function LiveProgress({ live, durationMs, canSeek, trackKey, onSeek, compact, line }: { live: () => number; durationMs: number; canSeek?: boolean; trackKey: string; onSeek?: (ms: number) => void; compact?: boolean; line?: boolean }) {
  const fill = useRef<HTMLDivElement>(null);
  const knob = useRef<HTMLDivElement>(null);
  const time = useRef<HTMLSpanElement>(null);
  const range = useRef<HTMLInputElement>(null);
  const slider = useRef<HTMLDivElement>(null);
  const shown = useRef<number | null>(null);
  const dragging = useRef<number | null>(null);
  const hold = useRef(0);

  // nouveau titre : on repart de sa position, sans glisser depuis l'ancien
  useEffect(() => {
    shown.current = null;
  }, [trackKey]);

  useAnimationFrame(() => {
    const target = dragging.current ?? (Date.now() < hold.current ? (shown.current ?? live()) : live());
    let v = shown.current;
    if (v == null || dragging.current != null || Math.abs(target - v) > 1500) v = target;
    else v += (target - v) * 0.18;
    shown.current = v;
    const r = durationMs > 0 ? Math.max(0, Math.min(1, v / durationMs)) : 0;
    if (fill.current) fill.current.style.transform = `scaleX(${r})`;
    if (knob.current) knob.current.style.left = `${r * 100}%`;
    if (time.current) {
      const t = formatTime(v);
      if (time.current.textContent !== t) {
        time.current.textContent = t;
        // lecteurs d'écran : la position annoncée suit, seconde par seconde
        slider.current?.setAttribute("aria-valuenow", String(Math.round(v / 1000)));
        slider.current?.setAttribute("aria-valuetext", t);
      }
    }
    if (range.current && dragging.current == null) range.current.value = String(Math.round(r * 1000));
  });

  const commit = () => {
    window.clearTimeout(nudge.current);
    if (dragging.current == null) return;
    onSeek?.(dragging.current);
    shown.current = dragging.current;
    dragging.current = null;
    // le lecteur applique le déplacement : on garde la nouvelle position un instant
    hold.current = Date.now() + 600;
  };

  // clavier et manette : ← → reculent ou avancent de cinq secondes. Plusieurs appuis de suite
  // s'additionnent à l'écran et ne font qu'un seul déplacement, envoyé dès qu'on s'arrête.
  const nudge = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(nudge.current), []);
  const onKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const steps = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!steps || !canSeek || durationMs <= 0) return;
    e.preventDefault();
    e.stopPropagation();
    dragging.current = seekBy(dragging.current ?? shown.current ?? live(), steps, durationMs);
    window.clearTimeout(nudge.current);
    nudge.current = window.setTimeout(commit, 420);
  };

  // mode réduit : un trait de 2 px au pied de la barre, rentré pour suivre ses coins arrondis
  if (line) {
    return (
      <div aria-hidden="true" className="pointer-events-none absolute right-6 bottom-[5px] left-6 h-[2px] overflow-hidden rounded-full bg-white/10">
        <div ref={fill} className="h-full origin-left rounded-full bg-[linear-gradient(90deg,var(--ibox-sky),var(--ibox-lavender))] will-change-transform" style={{ transform: "scaleX(0)" }} />
      </div>
    );
  }
  if (compact) {
    return (
      <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-white/12">
        <div ref={fill} className="h-full origin-left rounded-full bg-[linear-gradient(90deg,var(--ibox-sky),var(--ibox-lavender))] will-change-transform" style={{ transform: "scaleX(0)" }} />
      </div>
    );
  }
  return (
    <>
      <div
        // atteignable au clavier et à la manette, comme le volume (la glissière à la souris reste dessous)
        tabIndex={canSeek ? 0 : undefined}
        data-focusable={canSeek || undefined}
        data-nav-capture="x"
        role="slider"
        aria-label="Position dans le titre"
        aria-valuemin={0}
        aria-valuemax={Math.round(durationMs / 1000)}
        aria-valuenow={0}
        aria-disabled={!canSeek}
        ref={slider}
        onKeyDown={onKey}
        className="ibox-focusable group relative flex h-5 items-center rounded-full outline-none [--ring-radius:999px]"
      >
        <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-white/12">
          <div ref={fill} className="absolute inset-0 origin-left rounded-full bg-[linear-gradient(90deg,var(--ibox-sky),var(--ibox-lavender))] will-change-transform" style={{ transform: "scaleX(0)" }} />
        </div>
        <div ref={knob} aria-hidden="true" className="pointer-events-none absolute size-3.5 -translate-x-1/2 scale-0 rounded-full bg-white shadow transition-transform duration-200 group-hover:scale-100 group-focus-visible:scale-100" style={{ left: "0%" }} />
        <input
          ref={range}
          type="range"
          tabIndex={-1}
          aria-hidden="true"
          min={0}
          max={1000}
          defaultValue={0}
          disabled={!canSeek}
          onInput={(e) => {
            dragging.current = (Number((e.target as HTMLInputElement).value) / 1000) * durationMs;
          }}
          onPointerUp={commit}
          onKeyUp={commit}
          onBlur={commit}
          className="absolute inset-0 w-full cursor-pointer opacity-0 disabled:cursor-default"
        />
      </div>
      <div className="mt-1.5 flex justify-between text-[0.72rem] font-bold tracking-[-0.04em] text-white/50 tabular-nums">
        <span ref={time}>0:00</span>
        <span>{durationMs ? formatTime(durationMs) : "--:--"}</span>
      </div>
    </>
  );
}

/** Couleur moyenne de la pochette (lueur, ombre). Neutre si l'image est illisible (CORS). */
function useDominantColor(src: string | null): string {
  const [color, setColor] = useState("#6b7a99");
  useEffect(() => {
    if (!src) return setColor("#6b7a99");
    let alive = true;
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        const c = document.createElement("canvas");
        c.width = c.height = 16;
        const ctx = c.getContext("2d");
        if (!ctx) return;
        ctx.drawImage(img, 0, 0, 16, 16);
        const d = ctx.getImageData(0, 0, 16, 16).data;
        let r = 0, g = 0, b = 0, w = 0;
        for (let i = 0; i < d.length; i += 4) {
          // les pixels saturés comptent davantage : une lueur colorée plutôt que grise
          const max = Math.max(d[i], d[i + 1], d[i + 2]), min = Math.min(d[i], d[i + 1], d[i + 2]);
          const k = 1 + ((max - min) / 255) * 4;
          r += d[i] * k; g += d[i + 1] * k; b += d[i + 2] * k; w += k;
        }
        if (alive && w) setColor(`rgb(${Math.round(r / w)}, ${Math.round(g / w)}, ${Math.round(b / w)})`);
      } catch {
        /* image d'une autre origine sans CORS : couleur neutre */
      }
    };
    img.src = src;
    return () => {
      alive = false;
    };
  }, [src]);
  return color;
}
