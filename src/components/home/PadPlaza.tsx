import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { Game } from "@/domain/types";
import { useIsDark, useReducedMotion } from "@/app/shellState";
import { usePerfBudget } from "@/services/budget";
import { useInterfaceSleep } from "@/services/performance";
import { useInetbox, type InetFriend } from "@/services/inetbox";
import { useLibrary } from "@/services/library";
import { useSettings } from "@/services/settings";
import { usePackFrames } from "@/services/themePack";
import { crowd, known, PLAZA_CENTER, PLAZA_FRIEND_SPOTS, PLAZA_SPOTS, plazaGames, stroll, walk, type Person } from "./plaza";
import { PlazaFriends } from "./PlazaFriends";

/**
 * La place (thème Wii U) : des jeux tirés au hasard en cubes qui flottent, une foule dessous, le joueur au
 * centre, ses amis autour de lui (`PlazaFriends` : leur photo pour tête, cliquables). La foule est un
 * décor : elle ne dit rien.
 *
 * Le dessin (un seul canevas) s'arrête dès que la place n'est pas à l'écran, qu'iBox dort ou qu'un
 * jeu tourne ; en mouvement réduit et en mode allégé, c'est une image fixe.
 */
const EMPTY: InetFriend[] = [];
/** Une fois tout le monde arrivé, la promenade se contente de 30 images par seconde. */
const IDLE_FRAME_MS = 33;

/** Tirage en cours : gardé quand on revient d'une fiche ouverte depuis la place. */
let draw = newDraw();
function newDraw(): number {
  return Math.floor(Math.random() * 2 ** 30);
}
/** Le temps que la place soit sortie de l'écran avant de changer ses jeux. */
const LEAVE_MS = 700;

/** `open` : vue choisie (même sous une fiche ouverte) ; `shown` : vraiment à l'écran. */
export function PadPlaza({ open, shown, face }: { open: boolean; shown: boolean; face: (game: Game) => ReactNode }) {
  const all = useLibrary((s) => s.games);
  const [drawn, setDrawn] = useState(draw);
  // de retour au menu : d'autres jeux attendront à la prochaine visite
  const wasOpen = useRef(open);
  useEffect(() => {
    const left = wasOpen.current && !open;
    wasOpen.current = open;
    if (!left) return;
    const timer = window.setTimeout(() => setDrawn((draw = newDraw())), LEAVE_MS);
    return () => window.clearTimeout(timer);
  }, [open]);
  const me = useSettings((s) => s.profileName.trim() || "Joueur");
  const friends = useInetbox((s) => (s.status === "online" ? s.friends : EMPTY));
  const games = useMemo(() => {
    const real = all.filter((g) => !g.isDemo);
    return plazaGames(real.length ? real : all, drawn);
  }, [all, drawn]);
  // en jeu, puis connectés, puis favoris ; au-delà des places, les suivants restent dans le tiroir des amis
  const near = useMemo(
    () => [...friends].sort((a, b) => Number(!!b.gameTitle) - Number(!!a.gameTitle) || Number(b.status !== "offline") - Number(a.status !== "offline") || Number(!!b.favorite) - Number(!!a.favorite)).slice(0, PLAZA_FRIEND_SPOTS.length),
    [friends],
  );

  return (
    <div className="ibox-plaza">
      <div className="ibox-plaza-floor" aria-hidden />
      <Crowd shown={shown} cubes={games.length} me={me} />
      <div data-nav-group="pad-plaza">
        <PlazaFriends friends={near} shown={shown} />
        {games.map((g, i) => (
          <div key={g.id} className="ibox-pad-slot ibox-plaza-cube" data-plaza-cube={i} style={{ left: `${PLAZA_SPOTS[i].x * 100}%`, top: `${PLAZA_SPOTS[i].y * 100}%`, "--wait": `${-i * 0.6}s`, "--in": `${i * 0.11}s` } as CSSProperties}>
            {face(g)}
          </div>
        ))}
      </div>
    </div>
  );
}

function Crowd({ shown, cubes, me }: { shown: boolean; cubes: number; me: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const reduced = useReducedMotion();
  const light = usePerfBudget().light;
  const asleep = useInterfaceSleep((s) => s.asleep);
  const dark = useIsDark();
  const still = reduced || light;
  const each = light ? 4 : 8;
  const strollers = light ? 10 : 40;
  // les gens ne changent que si les jeux changent : revenir sur la place les retrouve en place
  const people = useMemo<Person[]>(
    () => [...crowd(cubes, each, strollers), known(me, PLAZA_CENTER)],
    [cubes, each, strollers, me],
  );

  /** ceux qui sont arrivés (gardé d'une visite à l'autre) */
  const arrived = useRef(new WeakSet<Person>());

  // personnages du pack : décodés une fois, le dessin d'iBox sert tant qu'ils ne sont pas prêts
  const frames = usePackFrames("plazaPeople");
  const [sprites, setSprites] = useState<HTMLImageElement[]>([]);
  useEffect(() => {
    let alive = true;
    void Promise.all((frames ?? []).map(async (src) => {
      const img = new Image();
      img.src = src;
      await img.decode();
      return img;
    })).then((l) => alive && setSprites(l), () => alive && setSprites([]));
    return () => { alive = false; };
  }, [frames]);

  useEffect(() => {
    const el = canvas.current;
    const g = el?.getContext("2d");
    if (!el || !g || !shown) return;
    let w = 0;
    let h = 0;
    let raf = 0;
    let last = performance.now();
    let drawn = 0;
    const here = arrived.current;
    const draw = (now: number) => {
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, el.width, el.height);
      const ratio = el.width / Math.max(1, w);
      people.sort((a, b) => a.y - b.y);
      for (const p of people) person(g, p, w, h, ratio, now, still, dark, sprites.length ? sprites[Math.floor(p.look * sprites.length)] : undefined);
    };
    const size = () => {
      w = el.clientWidth;
      h = el.clientHeight;
      const ratio = Math.min(1.5, window.devicePixelRatio || 1);
      el.width = Math.round(w * ratio);
      el.height = Math.round(h * ratio);
      draw(performance.now());
    };
    if (still) for (const p of people) { p.x = p.tx; p.y = p.ty; }
    const ro = new ResizeObserver(size);
    ro.observe(el);
    size();
    if (!still && !asleep) {
      const frame = (now: number) => {
        raf = requestAnimationFrame(frame);
        const dt = (now - last) / 1000;
        // d'abord l'arrivée, pressée ; chacun se promène ensuite à son allure
        let moving = false;
        for (const p of people) {
          if (here.has(p)) stroll(p, dt);
          else if (walk(p, dt)) moving = true;
          else here.add(p);
        }
        last = now;
        if (!moving && now - drawn < IDLE_FRAME_MS) return;
        drawn = now;
        draw(now);
      };
      raf = requestAnimationFrame(frame);
    }
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [people, shown, still, asleep, dark, sprites]);

  return <canvas ref={canvas} className="ibox-plaza-crowd" aria-hidden />;
}

/** Un personnage : une tête, des cheveux, un pull, deux jambes. Plus petit au fond. */
function person(g: CanvasRenderingContext2D, p: Person, w: number, h: number, ratio: number, now: number, still: boolean, dark: boolean, sprite?: HTMLImageElement): void {
  const moving = Math.hypot(p.tx - p.x, p.ty - p.y) > 0.003;
  const hop = still ? 0 : moving ? Math.abs(Math.sin(now / 130 + p.phase)) * 3 : Math.max(0, Math.sin(now / 900 + p.phase)) * 2;
  const s = ((h / 720) * (0.6 + p.y * 0.55) * (p.known ? 1.35 : 1)) * ratio;
  g.setTransform(s, 0, 0, s, p.x * w * ratio, p.y * h * ratio);
  g.fillStyle = dark ? "rgba(0,0,0,0.34)" : "rgba(40,60,70,0.16)";
  g.beginPath();
  g.ellipse(0, 1, 12, 4, 0, 0, Math.PI * 2);
  g.fill();
  g.translate(0, -hop);
  if (sprite) {
    // il se dandine en marchant, respire à l'arrêt, et regarde parfois de l'autre côté
    const tall = 62;
    if (!still) g.rotate(moving ? Math.sin(now / 130 + p.phase) * 0.07 : Math.sin(now / 1400 + p.phase) * 0.02);
    if (p.look * 7 % 1 > 0.5) g.scale(-1, 1);
    const wide = (tall * sprite.naturalWidth) / sprite.naturalHeight;
    g.drawImage(sprite, -wide / 2, -tall, wide, tall);
    return;
  }
  g.fillStyle = p.known ? "#ef7d1a" : "#58646c";
  g.fillRect(-6, -10, 4.5, 10);
  g.fillRect(1.5, -10, 4.5, 10);
  g.fillStyle = p.shirt;
  g.beginPath();
  g.roundRect(-8, -27, 16, 19, 6);
  g.fill();
  g.fillStyle = p.skin;
  g.beginPath();
  g.arc(0, -36, 11, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = p.hair;
  g.beginPath();
  g.arc(0, -37.5, 11.6, Math.PI, 0);
  g.fill();
  g.fillStyle = "#26201e";
  g.fillRect(-5, -36, 2, 3.4);
  g.fillRect(3, -36, 2, 3.4);
}
