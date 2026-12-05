import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { TWEEN } from "@/motion/tokens";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { Icon, type IconName } from "@/components/ui/Icon";
import { Shortcut, usePadGlyphs } from "@/components/ui/Shortcut";
import { MentionField, mentionIds, type Picked } from "@/components/community/Mentions";
import { ConfirmDialog } from "@/components/community/Moderation";
import { GiphyPicker } from "@/components/extras/CollectionsRow";
import { captures, community, quotaFull, quotaText, useCaptureUrl, type LocalCapture, type ShareQuota } from "@/services/community";
import { useInetbox } from "@/services/inetbox";
import { isTauri } from "@/services/native";
import { sound } from "@/services/sound";
import { useSettings } from "@/services/settings";
import { confirmButton, detectFamily } from "@/input/gamepad";
import { relativeDay } from "@/domain/text";
import {
  PALETTE, SIZE_MAX, SIZE_MIN, MAX_WIDTH, canRedo, canUndo, commit, compose, current, drawStrokes, fitSize, newHistory, redo, stickerAt, stickerBox, undo, addPoint,
  frameAt, type Doc, type History, type Point, type Sticker, type StickerSource, type Stroke, type Tool,
} from "./drawing";
import { decodeSticker, sniffType } from "./gifFrames";
import { assembleApng, type ApngFrame } from "./apng";
import { animatedRegion, timeline } from "./animatedPost";

/** Taille la plus lourde acceptée par iNetbox (le serveur refuse au-delà). */
const MAX_BYTES = 8 * 1024 * 1024;
/** Miniature du fil : 480 px de large et 256 Ko au plus (limite du serveur). */
const THUMB_WIDTH = 480;
const THUMB_BYTES = 256 * 1024;

const pngOf = async (c: HTMLCanvasElement) => {
  const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, "image/png"));
  return blob ? new Uint8Array(await blob.arrayBuffer()) : null;
};

type Base = { image: ImageBitmap; size: { width: number; height: number }; game: string | null; platform: string | null };

/**
 * Publier dans la Communauté : choisir une capture d'iBox (ou une image du PC), dessiner
 * dessus (feutre, crayon, gomme, toutes les couleurs, à la souris ou à la manette), y poser des
 * GIF animés, puis l'envoyer. Avec un GIF animé, la publication part en PNG animé (`apng.ts`) :
 * les GIF y bougent comme dans l'éditeur, partout où elle s'affiche (fil, grande image).
 */
export function PostComposer({ start, onClose, onPosted }: { start?: LocalCapture | null; onClose: () => void; onPosted: () => void }) {
  const [base, setBase] = useState<Base | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [confirm, setConfirm] = useState(false);

  const open = useCallback(async (load: () => Promise<Blob>, meta: { game: string | null; platform: string | null }) => {
    setLoading(true);
    setError(null);
    try {
      const image = await createImageBitmap(await load());
      setBase({ image, size: fitSize(image.width, image.height), ...meta });
      setDirty(false);
    } catch {
      setError("Cette image ne s’ouvre pas.");
    } finally {
      setLoading(false);
    }
  }, []);
  const openCapture = useCallback((c: LocalCapture) => open(async () => {
    const bytes = await (await import("@tauri-apps/api/core")).invoke<ArrayBuffer>("captures_read", { name: c.name });
    return new Blob([bytes]);
  }, { game: c.game ?? null, platform: c.platformId ?? null }), [open]);
  const startName = start?.name;
  useEffect(() => { if (start) void openCapture(start); }, [startName]); // eslint-disable-line react-hooks/exhaustive-deps

  // retour : de l'éditeur au choix de la capture (dessin en cours : on demande d'abord)
  const back = () => {
    if (base && dirty) setConfirm(true);
    else if (base) setBase(null);
    else onClose();
  };
  return (
    <>
      <Modal title="Nouvelle publication" subtitle={base ? "Dessinez, ajoutez des GIF, puis publiez" : "Choisissez une capture"} width="min(78rem, 96vw)" onClose={back}>
        {loading ? <div className="ibox-shimmer aspect-video max-h-[60vh] rounded-2xl opacity-40" /> : base ? (
          <Editor base={base} onDirty={setDirty} onBack={back} onPosted={onPosted} />
        ) : (
          <Picker error={error} onCapture={(c) => void openCapture(c)} onFile={(f) => void open(async () => f, { game: null, platform: null })} />
        )}
      </Modal>
      {confirm && (
        <ConfirmDialog title="Abandonner ce dessin ?" label="Abandonner" body="Les traits et les GIF posés sur cette capture seront perdus."
          onClose={() => setConfirm(false)} run={async () => { setConfirm(false); setBase(null); setDirty(false); }} />
      )}
    </>
  );
}

/** Étape 1 : les captures d'écran d'iBox (les clips restent sur le PC), ou une image du PC. */
function Picker({ error, onCapture, onFile }: { error: string | null; onCapture: (c: LocalCapture) => void; onFile: (f: File) => void }) {
  const [items, setItems] = useState<LocalCapture[] | null>(null);
  const file = useRef<HTMLInputElement>(null);
  useEffect(() => { captures.list().then((l) => setItems(l.filter((c) => c.kind !== "clip" && !c.name.endsWith(".mp4"))), () => setItems([])); }, []);
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-[0.92rem] font-semibold text-ink-soft">La publication est une image : une capture d’écran, que vous pouvez annoter.</p>
        <input ref={file} type="file" hidden accept="image/png,image/jpeg,image/webp" data-testid="compose-file" onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) onFile(f);
        }} />
        <Button icon="folder" onClick={() => file.current?.click()}>Image du PC…</Button>
      </div>
      {error && <p role="alert" className="mt-2 text-[0.88rem] font-bold text-peach-deep">{error}</p>}
      {!items ? (
        <div className="mt-4 grid grid-cols-[repeat(auto-fill,minmax(13rem,1fr))] gap-3">{[0, 1, 2].map((i) => <div key={i} className="ibox-shimmer aspect-video rounded-[1rem]" />)}</div>
      ) : items.length === 0 ? (
        <div className="mt-4 flex flex-col items-center rounded-[1.4rem] bg-cream-deep/60 px-6 py-10 text-center">
          <span className="grid size-14 place-items-center rounded-full bg-white text-ink-soft"><Icon name="front" size="1.6rem" /></span>
          <p className="mt-3 font-display text-[1.15rem] font-semibold text-ink">Aucune capture sur ce PC</p>
          <p className="mt-1 max-w-[28rem] text-[0.88rem] font-semibold text-ink-soft">Prenez-en une avec l’overlay, ou choisissez une image du PC.</p>
        </div>
      ) : (
        <div className="mt-4 grid max-h-[58vh] grid-cols-[repeat(auto-fill,minmax(13rem,1fr))] gap-3 overflow-y-auto p-1" data-nav-group="compose-captures">
          {items.map((c) => <CaptureTile key={c.name} item={c} onPick={() => { sound.play("open"); onCapture(c); }} />)}
        </div>
      )}
    </div>
  );
}

function CaptureTile({ item, onPick }: { item: LocalCapture; onPick: () => void }) {
  const url = useCaptureUrl({ local: item.name });
  return (
    <button type="button" data-focusable onClick={onPick} className="ibox-focusable ibox-lift overflow-hidden rounded-[1rem] bg-white text-left shadow-[0_10px_22px_-18px_rgba(30,40,70,0.55)] [--ring-radius:1rem]">
      <div className="aspect-video bg-ink/10">{url && <img src={url} alt="" loading="lazy" className="size-full object-cover" />}</div>
      <div className="px-3 py-1.5">
        <div data-no-i18n className="truncate text-[0.82rem] font-bold text-ink">{item.game ?? "iBox"}</div>
        <div className="text-[0.72rem] font-semibold text-ink-soft">{relativeDay(new Date(item.at).toISOString())}</div>
      </div>
    </button>
  );
}

const TOOLS: { id: Tool; label: string; icon: IconName }[] = [
  { id: "marker", label: "Feutre", icon: "marker" },
  { id: "pencil", label: "Crayon", icon: "edit" },
  { id: "eraser", label: "Gomme", icon: "eraser" },
  { id: "move", label: "Déplacer", icon: "grip" },
];

const hsl = (h: number, l: number) => {
  // conversion en #rrggbb : la même couleur que le reste de l'outil (palette, pipette)
  const s = 0.9;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    const c = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(c * 255).toString(16).padStart(2, "0");
  };
  return `#${f(0)}${f(8)}${f(4)}`;
};

/** Étape 2 : la capture et ses outils. */
function Editor({ base, onDirty, onBack, onPosted }: { base: Base; onDirty: (d: boolean) => void; onBack: () => void; onPosted: () => void }) {
  const { size } = base;
  const scale = size.width / MAX_WIDTH;
  const [history, setHistory] = useState<History>(() => newHistory());
  const doc = current(history);
  const [tool, setTool] = useState<Tool>("marker");
  const [color, setColor] = useState<string>(PALETTE[2]);
  const [hue, setHue] = useState(350);
  const [light, setLight] = useState(60);
  const [width, setWidth] = useState(12);
  const [selected, setSelected] = useState<number | null>(null);
  const [gifs, setGifs] = useState(false);
  const [sources] = useState(() => new Map<number, StickerSource>());
  const [, setSourcesVersion] = useState(0);
  const [focused, setFocused] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const ink = useMemo(() => { const c = document.createElement("canvas"); c.width = size.width; c.height = size.height; return c; }, [size.width, size.height]);
  // état vivant lu par les gestes et la manette (sans attendre un rendu de React)
  const live = useRef({ doc, tool, color, width, selected, history });
  live.current = { doc, tool, color, width, selected, history };
  const stroke = useRef<Stroke | null>(null);
  const drag = useRef<{ id: number; dx: number; dy: number; key: string } | null>(null);
  const cursor = useRef<{ p: Point; shown: boolean; hover: boolean }>({ p: { x: size.width / 2, y: size.height / 2 }, shown: false, hover: false });
  const frame = useRef(0);
  const started = useRef(performance.now());
  const nextId = useRef(1);

  useEffect(() => onDirty(history.index > 0), [history.index, onDirty]);
  // la capture ouverte, la toile prend la main (manette et clavier dessinent aussitôt)
  useEffect(() => { canvas.current?.focus({ preventScroll: true }); }, []);

  const sizes = useMemo(() => new Map([...sources].map(([k, v]) => [k, { width: v.width, height: v.height }])), [sources, doc]); // eslint-disable-line react-hooks/exhaustive-deps

  const paint = useCallback(() => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const el = canvas.current;
      const ctx = el?.getContext("2d");
      const ictx = ink.getContext("2d");
      if (!el || !ctx || !ictx) return;
      const { doc: d, selected: sel, tool: t, width: w } = live.current;
      ictx.clearRect(0, 0, size.width, size.height);
      drawStrokes(ictx, stroke.current ? [...d.strokes, stroke.current] : d.strokes);
      // les GIF s'animent dans l'éditeur (et dans l'image publiée, en PNG animé)
      const now = performance.now();
      compose(ctx, size, base.image, d, sources, ink, (_st, src) => frameAt(src, now - started.current));
      // repères de l'éditeur (jamais dans l'image publiée) : GIF choisi, curseur de la manette
      const s = d.stickers.find((x) => x.id === sel);
      if (s && t === "move") {
        const b = stickerBox(s, sources.get(s.src));
        ctx.save();
        ctx.lineWidth = Math.max(2, 3 * scale);
        ctx.setLineDash([10 * scale, 7 * scale]);
        ctx.strokeStyle = "#ffffff";
        ctx.shadowColor = "rgba(0,0,0,0.6)";
        ctx.shadowBlur = 6;
        ctx.translate(s.x, s.y);
        if (s.rotation) ctx.rotate((s.rotation * Math.PI) / 180);
        ctx.strokeRect(-b.w / 2, -b.h / 2, b.w, b.h);
        ctx.restore();
      }
      const c = cursor.current;
      if (c.shown || c.hover) {
        const r = t === "move" ? 14 * scale : Math.max(4, ((t === "pencil" ? w * 0.5 : w) * scale) / 2);
        ctx.save();
        ctx.lineWidth = Math.max(1.5, 2 * scale);
        ctx.strokeStyle = "rgba(0,0,0,0.7)";
        ctx.beginPath(); ctx.arc(c.p.x, c.p.y, r + 1.5, 0, Math.PI * 2); ctx.stroke();
        ctx.strokeStyle = "#ffffff";
        ctx.beginPath(); ctx.arc(c.p.x, c.p.y, r, 0, Math.PI * 2); ctx.stroke();
        if (c.shown) {
          ctx.beginPath();
          ctx.moveTo(c.p.x - r - 8 * scale, c.p.y); ctx.lineTo(c.p.x - r - 2, c.p.y);
          ctx.moveTo(c.p.x + r + 2, c.p.y); ctx.lineTo(c.p.x + r + 8 * scale, c.p.y);
          ctx.moveTo(c.p.x, c.p.y - r - 8 * scale); ctx.lineTo(c.p.x, c.p.y - r - 2);
          ctx.moveTo(c.p.x, c.p.y + r + 2); ctx.lineTo(c.p.x, c.p.y + r + 8 * scale);
          ctx.stroke();
        }
        ctx.restore();
      }
    });
  }, [base.image, ink, scale, size, sources]);
  useEffect(paint, [paint, doc, selected, tool, width]);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  // GIF animé posé : la toile se redessine à chaque image d'écran
  const animated = doc.stickers.some((s) => (sources.get(s.src)?.frames.length ?? 0) > 1);
  useEffect(() => {
    if (!animated) return;
    const id = window.setInterval(paint, 40);
    return () => window.clearInterval(id);
  }, [animated, paint]);

  const apply = useCallback((next: Doc, merge: string | null = null) => setHistory((h) => commit(h, next, merge)), []);

  // ——— gestes communs (souris, clavier, manette) ———
  const press = useCallback((p: Point, pointer = false) => {
    const { tool: t, color: c, width: w, doc: d } = live.current;
    if (t === "move") {
      // à la manette ou au clavier, le GIF choisi se saisit même si le curseur est à côté
      const hit = stickerAt(d, p, sizes) ?? (pointer ? null : d.stickers.find((s) => s.id === live.current.selected)) ?? null;
      setSelected(hit?.id ?? null);
      if (hit) drag.current = { id: hit.id, dx: hit.x - p.x, dy: hit.y - p.y, key: `move:${hit.id}:${performance.now()}` };
      return;
    }
    stroke.current = { tool: t, color: c, size: w * scale, points: [p] };
    paint();
  }, [paint, scale, sizes]);
  const moveTo = useCallback((p: Point) => {
    cursor.current.p = p;
    if (stroke.current) stroke.current = { ...stroke.current, points: addPoint(stroke.current.points, p) };
    const g = drag.current;
    if (g) {
      const d = live.current.doc;
      const stickers = d.stickers.map((s) => (s.id === g.id ? { ...s, x: p.x + g.dx, y: p.y + g.dy } : s));
      live.current.doc = { ...d, stickers };
      apply(live.current.doc, g.key);
    }
    paint();
  }, [apply, paint]);
  const release = useCallback(() => {
    const s = stroke.current;
    stroke.current = null;
    drag.current = null;
    if (s) {
      const d = live.current.doc;
      apply({ ...d, strokes: [...d.strokes, s] });
      sound.play("move");
    }
    paint();
  }, [apply, paint]);

  const toImage = (e: { clientX: number; clientY: number }): Point => {
    const r = canvas.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) * size.width) / r.width, y: ((e.clientY - r.top) * size.height) / r.height };
  };

  const resize = useCallback((id: number, factor: number) => {
    const d = live.current.doc;
    apply({ ...d, stickers: d.stickers.map((s) => (s.id === id ? { ...s, width: Math.min(size.width * 1.2, Math.max(size.width * 0.04, s.width * factor)) } : s)) }, `size:${id}`);
  }, [apply, size.width]);
  const stepSize = useCallback((dir: 1 | -1) => {
    const { tool: t, selected: sel } = live.current;
    if (t === "move" && sel !== null) resize(sel, dir > 0 ? 1.12 : 1 / 1.12);
    else setWidth((w) => Math.min(SIZE_MAX, Math.max(SIZE_MIN, Math.round(w * (dir > 0 ? 1.25 : 0.8)) + (dir > 0 ? 1 : -1))));
  }, [resize]);
  const stepColor = useCallback((dir: 1 | -1) => {
    const i = PALETTE.indexOf(live.current.color as (typeof PALETTE)[number]);
    setColor(PALETTE[(Math.max(0, i) + dir + PALETTE.length) % PALETTE.length]);
    if (live.current.tool === "eraser" || live.current.tool === "move") setTool("marker");
  }, []);
  const removeSelected = useCallback(() => {
    const { doc: d, selected: sel } = live.current;
    if (sel === null) return;
    apply({ ...d, stickers: d.stickers.filter((s) => s.id !== sel) });
    setSelected(null);
    sound.play("back");
  }, [apply]);

  // annuler / rétablir partout dans l'éditeur (hors champ de texte)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" && (t as HTMLInputElement).type === "text" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      if (!(e.ctrlKey || e.metaKey)) return;
      const k = e.key.toLowerCase();
      if (k === "z" && !e.shiftKey) { e.preventDefault(); setHistory(undo); }
      else if (k === "y" || (k === "z" && e.shiftKey)) { e.preventDefault(); setHistory(redo); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // clavier et manette sur la toile (elle garde les directions : data-nav-capture)
  const keys = useRef(new Set<string>());
  const onKeyDown = (e: React.KeyboardEvent<HTMLCanvasElement>) => {
    const k = e.key;
    const synthetic = !e.nativeEvent.isTrusted;
    if (k === "Escape") {
      // Retour : on quitte la toile pour les outils, sans fermer la fenêtre
      e.preventDefault();
      release();
      document.querySelector<HTMLElement>("[data-compose-tools] [data-focusable]")?.focus();
      return;
    }
    if (k.startsWith("Arrow") || k === "Enter" || k === " ") {
      e.preventDefault();
      // la manette passe par sa propre lecture (maintien du bouton, stick analogique)
      if (synthetic) return;
      // clavier : Espace ou Entrée pose le crayon (ou saisit le GIF), puis le relève ;
      // les flèches tracent entre les deux, sans devoir tenir deux touches à la fois
      if (k === "Enter" || k === " ") {
        if (e.repeat) return;
        cursor.current.shown = true;
        if (stroke.current || drag.current) release();
        else press(cursor.current.p);
        return;
      }
      keys.current.add(k);
      cursor.current.shown = true;
      const step = (e.shiftKey ? 40 : 10) * Math.max(1, scale * 1.5);
      const p = cursor.current.p;
      moveTo({
        x: Math.min(size.width, Math.max(0, p.x + (k === "ArrowRight" ? step : k === "ArrowLeft" ? -step : 0))),
        y: Math.min(size.height, Math.max(0, p.y + (k === "ArrowDown" ? step : k === "ArrowUp" ? -step : 0))),
      });
      return;
    }
    const lower = k.toLowerCase();
    if (lower === "e" || k === "]" || k === "+") { e.preventDefault(); stepSize(1); }
    else if (lower === "q" || k === "[" || k === "-") { e.preventDefault(); stepSize(-1); }
    else if (k === "PageDown") { e.preventDefault(); stepColor(1); }
    else if (k === "PageUp") { e.preventDefault(); stepColor(-1); }
    else if (lower === "x" && !e.ctrlKey) { e.preventDefault(); setHistory(undo); }
    else if (lower === "f" && !e.ctrlKey) { e.preventDefault(); setHistory(redo); }
    else if (k === "Delete" || k === "Backspace") { e.preventDefault(); removeSelected(); }
  };

  // manette : stick gauche ou croix pour le curseur, bouton de validation maintenu pour tracer
  const side = useSettings((s) => s.gamepadConfirm);
  useEffect(() => {
    if (!focused) return;
    let id = 0;
    let last = performance.now();
    let held = false;
    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const pad = [...(navigator.getGamepads?.() ?? [])].find((p): p is Gamepad => !!p && p.connected);
      if (pad) {
        let x = pad.axes[0] ?? 0;
        let y = pad.axes[1] ?? 0;
        const dead = (v: number) => (Math.abs(v) < 0.18 ? 0 : (v - Math.sign(v) * 0.18) / 0.82);
        x = dead(x);
        y = dead(y);
        if (pad.buttons[14]?.pressed) x = -0.6;
        if (pad.buttons[15]?.pressed) x = 0.6;
        if (pad.buttons[12]?.pressed) y = -0.6;
        if (pad.buttons[13]?.pressed) y = 0.6;
        const speed = size.width * 0.75; // la largeur de l'image en un peu plus d'une seconde, stick à fond
        if (x || y) {
          const p = cursor.current.p;
          cursor.current.shown = true;
          // courbe douce : précis au bord du stick, rapide à fond
          const curve = (v: number) => Math.sign(v) * v * v;
          moveTo({ x: Math.min(size.width, Math.max(0, p.x + curve(x) * speed * dt)), y: Math.min(size.height, Math.max(0, p.y + curve(y) * speed * dt)) });
        }
        const index = confirmButton(detectFamily(pad.id), side) === "south" ? 0 : 1;
        const down = !!pad.buttons[index]?.pressed;
        if (down && !held) { cursor.current.shown = true; press(cursor.current.p); }
        if (!down && held) release();
        held = down;
      }
      id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(id); if (held) release(); };
  }, [focused, moveTo, press, release, side, size]);

  // ——— GIF ———
  const [gifError, setGifError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const addSticker = async (load: () => Promise<ArrayBuffer>) => {
    setAdding(true);
    setGifError(null);
    try {
      const bytes = await load();
      const type = sniffType(bytes);
      if (!type) throw new Error();
      const source = await decodeSticker(bytes, type);
      const src = nextId.current++;
      sources.set(src, source);
      setSourcesVersion((v) => v + 1);
      const id = nextId.current++;
      const sticker: Sticker = { id, src, x: size.width / 2, y: size.height / 2, width: Math.min(size.width * 0.24, source.width * 2.2 * Math.max(1, scale)), frame: 0 };
      const d = live.current.doc;
      apply({ ...d, stickers: [...d.stickers, sticker] });
      setSelected(id);
      setTool("move");
      setGifs(false);
      sound.play("select");
      requestAnimationFrame(() => canvas.current?.focus());
    } catch {
      setGifError("Ce GIF ne s’ouvre pas.");
    } finally {
      setAdding(false);
    }
  };
  const fetchGif = async (url: string) => {
    if (isTauri()) return (await import("@tauri-apps/api/core")).invoke<ArrayBuffer>("image_fetch", { url });
    return (await fetch(url)).arrayBuffer();
  };
  const [gifKey, setGifKey] = useState(false);
  useEffect(() => {
    if (!isTauri()) return;
    void import("@tauri-apps/api/core").then(({ invoke }) => invoke<boolean>("giphy_key_status")).then(setGifKey, () => setGifKey(false));
  }, []);
  const gifFile = useRef<HTMLInputElement>(null);

  const sel = doc.stickers.find((s) => s.id === selected) ?? null;
  const selSource = sel ? sources.get(sel.src) : undefined;
  const setRotation = (deg: number) => {
    if (!sel) return;
    apply({ ...doc, stickers: doc.stickers.map((s) => (s.id === sel.id ? { ...s, rotation: deg } : s)) }, `rotation:${sel.id}`);
  };
  const toFront = () => {
    if (!sel) return;
    apply({ ...doc, stickers: [...doc.stickers.filter((s) => s.id !== sel.id), sel] });
  };

  // ——— envoi ———
  const user = useInetbox((s) => s.user);
  const [caption, setCaption] = useState("");
  const picked = useRef<Picked>(new Map());
  const [quota, setQuota] = useState<ShareQuota | null>(null);
  useEffect(() => { if (user) community.quota().then(setQuota).catch(() => undefined); }, [user]);
  const full = quotaFull(quota, Date.now());
  const quotaLine = quotaText(quota, Date.now());
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const render = async (): Promise<Uint8Array> => {
    // même composition que l'écran, sans les repères ; plus petite si elle dépasse 8 Mo
    for (let f = 1; f > 0.3; f *= 0.8) {
      const w = Math.round(size.width * f);
      const h = Math.round(size.height * f);
      const out = document.createElement("canvas");
      out.width = w;
      out.height = h;
      const ctx = out.getContext("2d")!;
      ctx.scale(f, f);
      const ictx = ink.getContext("2d")!;
      ictx.clearRect(0, 0, size.width, size.height);
      drawStrokes(ictx, doc.strokes);
      compose(ctx, size, base.image, doc, sources, ink);
      const blob = await new Promise<Blob | null>((ok) => out.toBlob(ok, "image/png"));
      if (blob && blob.size <= MAX_BYTES) return new Uint8Array(await blob.arrayBuffer());
    }
    throw { message: "Image trop lourde (8 Mo au plus)." };
  };
  /**
   * PNG animé : la composition entière à l'instant 0, puis seulement la zone des GIF à chaque
   * instant de la boucle. Plus petit (moins d'images, puis image réduite) s'il dépasse `limit` ;
   * null si rien ne tient (la publication part alors en image fixe).
   */
  const renderAnimated = async (limit: number, maxWidth = size.width): Promise<Uint8Array | null> => {
    const region = animatedRegion(doc.stickers, sources, size);
    if (!region) return null;
    const ictx = ink.getContext("2d")!;
    ictx.clearRect(0, 0, size.width, size.height);
    drawStrokes(ictx, doc.strokes);
    const top = Math.min(1, maxWidth / size.width);
    for (const [shrink, slower] of [[1, 1], [1, 2], [0.8, 2], [0.64, 4], [0.5, 4]] as const) {
      const f = top * shrink;
      const moments = timeline(doc.stickers, sources, slower);
      if (moments.length < 2) return null;
      const out = document.createElement("canvas");
      out.width = Math.max(1, Math.round(size.width * f));
      out.height = Math.max(1, Math.round(size.height * f));
      const ctx = out.getContext("2d")!;
      const rx = Math.floor(region.x * f), ry = Math.floor(region.y * f);
      const crop = document.createElement("canvas");
      crop.width = Math.max(1, Math.min(out.width - rx, Math.ceil((region.x + region.w) * f) - rx));
      crop.height = Math.max(1, Math.min(out.height - ry, Math.ceil((region.y + region.h) * f) - ry));
      const cctx = crop.getContext("2d")!;
      const frames: ApngFrame[] = [];
      let bytes = 0;
      for (const [i, m] of moments.entries()) {
        ctx.setTransform(f, 0, 0, f, 0, 0);
        compose(ctx, size, base.image, doc, sources, ink, (_st, src) => frameAt(src, m.at));
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        let png: Uint8Array | null;
        if (i === 0) png = await pngOf(out);
        else {
          cctx.clearRect(0, 0, crop.width, crop.height);
          cctx.drawImage(out, rx, ry, crop.width, crop.height, 0, 0, crop.width, crop.height);
          png = await pngOf(crop);
        }
        if (!png) return null;
        bytes += png.length;
        if (bytes > limit) break;
        frames.push(i === 0 ? { png, x: 0, y: 0, delay: m.delay } : { png, x: rx, y: ry, delay: m.delay });
      }
      if (bytes > limit) continue;
      try { return assembleApng(frames); } catch { return null; }
    }
    return null;
  };
  const animatedPost = doc.stickers.some((s) => (sources.get(s.src)?.frames.length ?? 0) > 1);
  const publish = async () => {
    setBusy(true);
    setStatus(null);
    try {
      // GIF animés : PNG animé, avec sa miniature animée pour le fil ; sinon image fixe
      const moving = animatedPost ? await renderAnimated(MAX_BYTES - THUMB_BYTES) : null;
      const thumb = moving ? await renderAnimated(THUMB_BYTES, THUMB_WIDTH) : null;
      const png = moving ?? await render();
      await captures.shareImage(png, { game: base.game, platform: base.platform, caption: caption.trim() || undefined, mentions: mentionIds(caption, picked.current) }, thumb);
      sound.play("select");
      onPosted();
    } catch (err) {
      const e = err as { code?: string; message?: string; retryAfterSeconds?: number };
      if (e.code === "DAILY_SHARE_LIMIT") setQuota((q) => ({ limit: q?.limit ?? 3, used: q?.limit ?? 3, resetAt: Date.now() + (e.retryAfterSeconds ?? 3600) * 1000 }));
      else setStatus(e.message ?? "Le partage a échoué.");
    } finally {
      setBusy(false);
      paint();
    }
  };

  const glyphs = usePadGlyphs();
  const drawing = tool !== "move";
  return (
    <div className="flex flex-col gap-3">
      <div className="flex min-h-0 gap-4 max-[60rem]:flex-col">
        <div className="relative flex min-w-0 flex-1 flex-col items-center justify-center rounded-2xl bg-[#11151d] p-2">
          <canvas
            ref={canvas}
            width={size.width}
            height={size.height}
            tabIndex={0}
            data-focusable
            data-nav-capture="xy"
            data-autofocus
            aria-label="Zone de dessin"
            onFocus={() => setFocused(true)}
            onBlur={() => { setFocused(false); release(); cursor.current.shown = false; keys.current.clear(); paint(); }}
            onKeyDown={onKeyDown}
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              e.currentTarget.setPointerCapture(e.pointerId);
              cursor.current.shown = false;
              cursor.current.p = toImage(e);
              press(cursor.current.p, true);
            }}
            onPointerMove={(e) => { cursor.current.hover = e.pointerType === "mouse"; cursor.current.shown = false; moveTo(toImage(e)); }}
            onPointerUp={release}
            onPointerCancel={release}
            onPointerLeave={() => { cursor.current.hover = false; paint(); }}
            onWheel={(e) => { if (tool === "move" && selected !== null) resize(selected, e.deltaY < 0 ? 1.08 : 1 / 1.08); else stepSize(e.deltaY < 0 ? 1 : -1); }}
            className={`ibox-focusable block h-auto max-h-[min(56vh,34rem)] w-auto max-w-full touch-none rounded-xl [--ring-radius:0.75rem] ${drawing ? "cursor-crosshair" : "cursor-grab"}`}
          />
          <AnimatePresence>
            {focused && (
              <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={TWEEN.fast}
                className="pointer-events-none mt-2 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-[0.78rem] font-bold text-[rgba(255,255,255,0.85)]">
                <span className="inline-flex items-center gap-1.5"><Shortcut size="sm" combo={glyphs ? undefined : "↑↓←→"} pad={["ls"]} />Curseur</span>
                <span className="inline-flex items-center gap-1.5"><Shortcut size="sm" combo="Espace" pad={["confirm"]} />{glyphs ? (drawing ? "Tracer (maintenir)" : "Saisir un GIF (maintenir)") : drawing ? "Poser ou lever le crayon" : "Saisir ou lâcher le GIF"}</span>
                <span className="inline-flex items-center gap-1.5"><Shortcut size="sm" combo="Q" pad={["lb"]} /><Shortcut size="sm" combo="E" pad={["rb"]} />{drawing ? "Épaisseur" : "Taille"}</span>
                <span className="inline-flex items-center gap-1.5"><Shortcut size="sm" combo="Pg↑" pad={["lt"]} /><Shortcut size="sm" combo="Pg↓" pad={["rt"]} />Couleur</span>
                <span className="inline-flex items-center gap-1.5"><Shortcut size="sm" combo="X" pad={["west"]} />Défaire</span>
                <span className="inline-flex items-center gap-1.5"><Shortcut size="sm" combo="F" pad={["north"]} />Rétablir</span>
                <span className="inline-flex items-center gap-1.5"><Shortcut size="sm" combo="Échap" pad={["back"]} />Outils</span>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <aside data-compose-tools className="flex w-[19rem] shrink-0 flex-col gap-3 overflow-y-auto pr-1 max-[60rem]:w-full" style={{ maxHeight: "min(60vh, 37rem)" }}>
          {gifs ? (
            <section className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-[1.05rem] font-semibold text-ink">Ajouter un GIF</h3>
                <Button size="md" icon="back" onClick={() => setGifs(false)}>Retour</Button>
              </div>
              {gifKey ? <GiphyPicker columns={3} onPicked={(url) => void addSticker(() => fetchGif(url))}
                fieldClassName="h-11 bg-[color-mix(in_srgb,var(--ibox-ink)_12%,transparent)] text-[0.95rem] shadow-[inset_0_0_0_2px_color-mix(in_srgb,var(--ibox-ink)_55%,transparent)] placeholder:text-ink focus:shadow-[inset_0_0_0_2px_var(--accent)]" /> : (
                <p className="rounded-xl bg-cream-deep/70 p-3 text-[0.82rem] font-semibold text-ink-soft">La recherche de GIF animés demande une clé gratuite : Paramètres › Vous › Services connectés.</p>
              )}
              <input ref={gifFile} type="file" hidden accept="image/gif,image/png,image/webp" data-testid="compose-gif-file" onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) void addSticker(() => f.arrayBuffer());
              }} />
              <Button icon="folder" className="mt-4" onClick={() => gifFile.current?.click()}>GIF ou image du PC…</Button>
              {adding && <p role="status" className="text-[0.8rem] font-bold text-ink-soft">Chargement…</p>}
              {gifError && <p role="alert" className="text-[0.8rem] font-bold text-peach-deep">{gifError}</p>}
            </section>
          ) : (
            <>
              <section>
                <h3 className="mb-1.5 text-[0.78rem] font-extrabold tracking-wide text-ink-soft uppercase">Outil</h3>
                <div className="grid grid-cols-4 gap-1.5" data-nav-group="compose-tool">
                  {TOOLS.map((t) => (
                    <button key={t.id} type="button" data-focusable aria-pressed={tool === t.id} onClick={() => { sound.play("move"); setTool(t.id); }}
                      className={`ibox-focusable flex flex-col items-center gap-0.5 rounded-xl py-2 text-[0.72rem] font-extrabold [--ring-radius:0.75rem] ${tool === t.id ? "bg-ink text-white" : "bg-cream-deep text-ink-soft hover:bg-white hover:text-ink"}`}>
                      <Icon name={t.icon} size="1.3rem" />{t.label}
                    </button>
                  ))}
                </div>
              </section>

              {tool === "move" ? (
                <section className="rounded-2xl bg-cream-deep/60 p-3">
                  {sel && selSource ? (
                    <div className="flex flex-col gap-2.5">
                      <Slider label="Taille" min={4} max={120} value={Math.round((sel.width / size.width) * 100)}
                        onChange={(v) => apply({ ...doc, stickers: doc.stickers.map((s) => (s.id === sel.id ? { ...s, width: (v / 100) * size.width } : s)) }, `size:${sel.id}`)} />
                      <Slider label="Rotation" min={-180} max={180} value={Math.round(sel.rotation ?? 0)} onChange={setRotation}
                        shown={`${Math.round(sel.rotation ?? 0)}°`} />
                      <div className="flex flex-wrap gap-1.5">
                        <Button size="md" icon="front" onClick={toFront}>Devant</Button>
                        <Button size="md" icon="trash" onClick={removeSelected}>Retirer</Button>
                      </div>
                    </div>
                  ) : (
                    <p className="text-[0.82rem] font-semibold text-ink-soft">{doc.stickers.length ? "Cliquez sur un GIF pour le déplacer, la molette change sa taille." : "Aucun GIF posé pour l’instant."}</p>
                  )}
                </section>
              ) : (
                <>
                  {tool !== "eraser" && (
                    <section>
                      <h3 className="mb-1.5 text-[0.78rem] font-extrabold tracking-wide text-ink-soft uppercase">Couleur</h3>
                      <div className="grid grid-cols-6 gap-1.5" data-nav-group="compose-color">
                        {PALETTE.map((c) => (
                          <button key={c} type="button" data-focusable aria-label={`Couleur ${c}`} aria-pressed={color === c} onClick={() => { sound.play("move"); setColor(c); }}
                            className={`ibox-focusable aspect-square rounded-full shadow-[inset_0_0_0_1px_rgba(0,0,0,0.15)] [--ring-radius:999px] ${color === c ? "outline-3 outline-offset-2 outline-ink" : ""}`}
                            style={{ background: c }} />
                        ))}
                      </div>
                      <div className="mt-2.5 flex flex-col gap-2">
                        <Slider label="Teinte" min={0} max={359} value={hue} track="linear-gradient(90deg,#f00,#ff0,#0f0,#0ff,#00f,#f0f,#f00)"
                          onChange={(v) => { setHue(v); setColor(hsl(v, light / 100)); }} />
                        <Slider label="Clarté" min={8} max={92} value={light} track={`linear-gradient(90deg,#000,${hsl(hue, 0.5)},#fff)`}
                          onChange={(v) => { setLight(v); setColor(hsl(hue, v / 100)); }} />
                        <label className="flex items-center justify-between gap-2 text-[0.8rem] font-bold text-ink-soft">
                          Couleur exacte
                          {/* pastille ronde comme les autres ; le sélecteur de Windows est posé dessus, invisible */}
                          <span className="relative size-8 shrink-0 rounded-full shadow-[inset_0_0_0_1px_rgba(0,0,0,0.15)] focus-within:outline-3 focus-within:outline-offset-2 focus-within:outline-[var(--accent)]" style={{ background: color }}>
                            <input type="color" value={color} onChange={(e) => setColor(e.target.value)} data-focusable aria-label="Couleur exacte"
                              className="absolute inset-0 size-full cursor-pointer rounded-full opacity-0" />
                          </span>
                        </label>
                      </div>
                    </section>
                  )}
                  <section>
                    <Slider label={tool === "eraser" ? "Taille de la gomme" : "Épaisseur"} min={SIZE_MIN} max={SIZE_MAX} value={width} onChange={setWidth}
                      after={<span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-full bg-cream-deep">
                        <span className="rounded-full" style={{ width: Math.max(3, (tool === "pencil" ? width * 0.5 : width) * 0.5), height: Math.max(3, (tool === "pencil" ? width * 0.5 : width) * 0.5), background: tool === "eraser" ? "var(--ibox-ink-soft)" : color }} />
                      </span>} />
                  </section>
                </>
              )}

              <section className="flex flex-wrap gap-1.5">
                <Button size="md" icon="turnLeft" disabled={!canUndo(history)} onClick={() => setHistory(undo)}>Défaire</Button>
                <Button size="md" icon="redo" disabled={!canRedo(history)} onClick={() => setHistory(redo)}>Rétablir</Button>
              </section>
              <Button icon="smile" onClick={() => { setGifs(true); setGifError(null); }}>Ajouter un GIF</Button>
            </>
          )}
        </aside>
      </div>

      <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); if (!busy && !full && user) void publish(); }}>
        <Button type="button" icon="back" onClick={onBack}>Autre capture</Button>
        <div className="flex h-11 min-w-[14rem] flex-1 items-center rounded-full bg-cream-deep px-4 transition-shadow focus-within:shadow-[0_0_0_3px_rgba(74,91,234,0.25)]">
          <MentionField value={caption} onChange={setCaption} onPick={(f) => picked.current.set(f.id, f.displayName)} maxLength={200}
            placeholder="Un mot sur ce moment… (@ pour identifier un ami)" label="Légende" />
        </div>
        {user ? (
          <Button type="submit" variant="primary" icon="globe" disabled={busy || full}>{busy ? "Envoi…" : "Publier"}</Button>
        ) : (
          <Button type="button" variant="primary" icon="user" onClick={() => useInetbox.getState().show()}>Se connecter</Button>
        )}
        {user && quotaLine && <p className={`w-full text-[0.85rem] font-bold ${full ? "text-peach-deep" : "text-ink-soft"}`}>{quotaLine}</p>}
        {status && <p role="alert" className="w-full text-[0.88rem] font-extrabold text-peach-deep">{status}</p>}
      </form>
    </div>
  );
}

/** Curseur réglable à la souris, au clavier et à la manette (← → sur un curseur). */
function Slider({ label, min, max, value, onChange, shown, track, after }: {
  label: string; min: number; max: number; value: number; onChange: (v: number) => void; shown?: string; track?: string; after?: React.ReactNode;
}) {
  return (
    <label className="flex items-center gap-2.5">
      <span className="w-[5.5rem] shrink-0 text-[0.8rem] font-bold text-ink-soft">{label}</span>
      <input type="range" min={min} max={max} value={value} data-focusable aria-label={label} onChange={(e) => onChange(Number(e.target.value))}
        className="ibox-focusable ibox-range min-w-0 flex-1 cursor-pointer [--ring-radius:999px]"
        style={{ background: track ?? "color-mix(in srgb, var(--ibox-ink) 18%, transparent)" }} />
      {shown !== undefined ? <span className="w-12 shrink-0 text-right text-[0.78rem] font-extrabold text-ink tabular-nums" data-no-i18n>{shown}</span> : after}
    </label>
  );
}
