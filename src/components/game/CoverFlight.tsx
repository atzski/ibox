/**
 * Ouverture d'une fiche : la jaquette choisie s'envole de sa place (grille, rangée, case de
 * l'accueil) jusqu'au boîtier de la fiche, puis s'y fond pendant que le boîtier 3D apparaît.
 *
 * Le boîtier est une scène WebGL : la vraie jaquette ne peut pas « devenir » le boîtier. On fait
 * donc voler une copie légère (une image), en transformations seulement (calculées par la carte
 * graphique) : elle est posée à la taille d'arrivée, et part de la place d'origine par une
 * translation et une mise à l'échelle qui reviennent à zéro.
 *
 * L'origine est notée au clic (phase de capture, donc avant la navigation) sur toute carte de
 * jeu : `[data-focus-id="game:<id>"]` (grille, rangées) ou `[data-cover-flight="<id>"]`. La
 * manette et le clavier passent aussi par un clic. Une origine trop ancienne est ignorée.
 */
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useIsPresent } from "motion/react";
import { create } from "zustand";
import { useReducedMotion } from "@/app/shellState";

interface Origin { gameId: string; rect: DOMRect; src: string; at: number }

let origin: Origin | null = null;
const MAX_AGE = 1200;

function remember(e: MouseEvent) {
  const el = (e.target as Element | null)?.closest<HTMLElement>('[data-focus-id^="game:"], [data-cover-flight]');
  if (!el) return;
  noteCoverOrigin(el.dataset.coverFlight ?? el.dataset.focusId!.slice("game:".length), el);
}

/** Note la jaquette de `el` comme point de départ (pour une ouverture sans clic : manette, clavier). */
export function noteCoverOrigin(gameId: string, el: Element | null) {
  // croix du thème PS3 : ses lignes montrent une illustration, pas la jaquette ; rien ne s'envole
  if (el?.closest("[data-no-cover-flight]")) return;
  const img = el?.querySelector<HTMLImageElement>("img");
  const src = img?.currentSrc || img?.src;
  if (!img || !src || !img.complete) return;
  const rect = img.getBoundingClientRect();
  if (rect.width < 8 || rect.height < 8) return;
  origin = { gameId, rect, src, at: performance.now() };
}

if (typeof document !== "undefined") document.addEventListener("click", remember, true);

/** Reprend l'origine notée pour ce jeu (une seule fois), si elle est récente. */
function takeOrigin(gameId: string): Origin | null {
  const o = origin;
  origin = null;
  if (!o || o.gameId !== gameId || performance.now() - o.at > MAX_AGE) return null;
  return o;
}

/** Jaquette du dernier vol, par jeu : le retour à la grille la reprend. */
const flown = new Map<string, string>();

/**
 * Retour de la fiche : la jaquette repart du boîtier et se repose à sa place dans la grille (ou la
 * rangée) qui revient. Hors React (l'écran de la fiche est déjà parti) : une image posée sur la
 * page, animée par le navigateur (transformations et opacité), la vraie jaquette masquée le temps
 * du vol. Rien si la carte n'est pas revenue à l'écran à temps (autre écran, étagère 3D).
 */
function flyBack(gameId: string, from: DOMRect, reduced: boolean) {
  const src = flown.get(gameId);
  if (!src || reduced || from.width < 40) return;
  const start = performance.now();
  const seek = () => {
    const card = document.querySelector(`[data-focus-id="game:${CSS.escape(gameId)}"], [data-cover-flight="${CSS.escape(gameId)}"], #flat-${CSS.escape(gameId)}`);
    if (card?.closest("[data-no-cover-flight]")) return;
    const img = card?.querySelector<HTMLImageElement>("img");
    const r = img?.getBoundingClientRect();
    const visible = r && r.width > 8 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
    if (!img || !r || !visible || !img.complete) {
      if (performance.now() - start < 700) requestAnimationFrame(seek);
      return;
    }
    // départ : debout au centre du boîtier, à la taille de sa face (comme à l'aller)
    const ratio = r.width / r.height;
    let h = from.height * 0.72;
    let w = h * ratio;
    if (w > from.width * 0.8) { w = from.width * 0.8; h = w / ratio; }
    const fx = from.left + (from.width - w) / 2 - r.left, fy = from.top + (from.height - h) / 2 - r.top;
    const ghost = document.createElement("img");
    ghost.src = src;
    ghost.alt = "";
    ghost.setAttribute("aria-hidden", "true");
    Object.assign(ghost.style, {
      position: "fixed", left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`, zIndex: "250",
      pointerEvents: "none", objectFit: "cover", borderRadius: "0.7rem", transformOrigin: "0 0", willChange: "transform",
      boxShadow: "0 18px 36px -14px rgba(40,20,30,0.5)",
    });
    document.body.appendChild(ghost);
    img.style.visibility = "hidden";
    const anim = ghost.animate(
      [
        { transform: `translate(${fx}px, ${fy}px) scale(${w / r.width}, ${h / r.height})`, opacity: 0.4 },
        { transform: `translate(${fx * 0.15}px, ${fy * 0.15}px) scale(1.04)`, opacity: 1, offset: 0.7 },
        { transform: "none", opacity: 1 },
      ],
      { duration: 480, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
    );
    const done = () => { img.style.visibility = ""; ghost.remove(); };
    anim.onfinish = done;
    anim.oncancel = done;
  };
  requestAnimationFrame(seek);
}

/**
 * Vol en cours, partagé avec la visionneuse 3D de la fiche. Créer le boîtier 3D (contexte WebGL,
 * textures, shaders) occupe la carte graphique ~100 à 250 ms : pendant le vol, la jaquette
 * saccadait (mesuré : trois trous de 110, 55 et 55 ms en plein vol). La visionneuse attend donc
 * que la jaquette soit posée (`landed`) pour se créer, et la jaquette reste posée, immobile,
 * jusqu'à ce que le boîtier soit dessiné (`caseReady`), puis s'y fond.
 */
interface FlightState { gameId: string | null; landed: boolean; caseReady: boolean }
export const useCoverFlight = create<FlightState>(() => ({ gameId: null, landed: false, caseReady: false }));

/** Le boîtier de `gameId` est dessiné (ou n'aura pas de 3D) : la jaquette posée peut s'effacer. */
export function markCoverCaseReady(gameId: string): void {
  const s = useCoverFlight.getState();
  if (s.gameId === gameId && !s.caseReady) useCoverFlight.setState({ caseReady: true });
}

/**
 * La visionneuse 3D de `gameId` doit-elle attendre la fin du vol de la jaquette ? Décidé dès le
 * premier rendu de la fiche (l'origine notée au clic), avant que le vol ne parte : sinon le
 * boîtier commencerait à se créer dans la même image. Filet : jamais plus d'une seconde.
 */
export function useCoverFlightHold(gameId: string): boolean {
  const reduced = useReducedMotion();
  const [held, setHeld] = useState(() => !reduced && hasCoverOrigin(gameId));
  const landed = useCoverFlight((s) => s.gameId === gameId && s.landed);
  useEffect(() => {
    if (!held) return;
    if (landed) { setHeld(false); return; }
    const t = window.setTimeout(() => setHeld(false), 1000);
    return () => window.clearTimeout(t);
  }, [held, landed]);
  return held;
}

/** Une origine récente est-elle notée pour ce jeu ? (sans la consommer) */
function hasCoverOrigin(gameId: string): boolean {
  return !!origin && origin.gameId === gameId && performance.now() - origin.at <= MAX_AGE;
}

/** Durée du vol (ms) et attente maximale du boîtier une fois posée (rendu lent, contexte refusé). */
const FLIGHT_MS = 560;
const HOLD_MAX_MS = 900;

interface Flight { src: string; to: { left: number; top: number; width: number; height: number }; from: { x: number; y: number; sx: number; sy: number } }

/** La jaquette qui vole jusqu'à `target` (la zone du boîtier), s'y pose, puis se fond dans le boîtier. */
export function CoverFlight({ gameId, target }: { gameId: string; target: RefObject<HTMLElement | null> }) {
  const reduced = useReducedMotion();
  const [flight, setFlight] = useState<Flight | null>(null);
  const img = useRef<HTMLImageElement>(null);
  const caseReady = useCoverFlight((s) => s.gameId === gameId && s.caseReady);
  const [landed, setLanded] = useState(false);
  // la fiche part (ou change de jeu) : plus de vol en cours pour la visionneuse
  useEffect(() => () => {
    if (useCoverFlight.getState().gameId === gameId) useCoverFlight.setState({ gameId: null, landed: false, caseReady: false });
  }, [gameId]);
  // la fiche se ferme : la jaquette retourne à sa place
  const present = useIsPresent();
  useEffect(() => {
    if (present) return;
    const box = target.current?.getBoundingClientRect();
    if (box) flyBack(gameId, box, reduced);
  }, [present, gameId, target, reduced]);
  useLayoutEffect(() => {
    const o = takeOrigin(gameId);
    if (!o || reduced) return;
    // la zone du boîtier peut n'être posée qu'une ou deux images plus tard (écran qui se monte) :
    // on l'attend un court instant au lieu de perdre le vol
    let frame = 0;
    let tries = 0;
    const start = () => {
      const box = target.current?.getBoundingClientRect();
      if (!box || box.width < 40 || box.height < 40) {
        if (++tries < 20) frame = requestAnimationFrame(start);
        return;
      }
      // arrivée : la jaquette debout au centre du boîtier, à peu près à la taille de sa face
      const ratio = o.rect.width / o.rect.height;
      let height = box.height * 0.72;
      let width = height * ratio;
      if (width > box.width * 0.8) { width = box.width * 0.8; height = width / ratio; }
      const to = { left: box.left + (box.width - width) / 2, top: box.top + (box.height - height) / 2, width, height };
      flown.set(gameId, o.src);
      useCoverFlight.setState({ gameId, landed: false, caseReady: false });
      setFlight({
        src: o.src,
        to,
        from: { x: o.rect.left - to.left, y: o.rect.top - to.top, sx: o.rect.width / width, sy: o.rect.height / height },
      });
    };
    start();
    return () => cancelAnimationFrame(frame);
  }, [gameId, target, reduced]);

  // Vol : animation du navigateur (carte graphique), transformations seulement. Le ressort est
  // échantillonné en images clés : il ne dépend plus du fil principal, occupé à monter la fiche.
  useLayoutEffect(() => {
    const el = img.current;
    if (!flight || !el) return;
    const anim = el.animate(flightKeyframes(flight.from), { duration: FLIGHT_MS, easing: "linear" });
    anim.onfinish = () => {
      setLanded(true);
      if (useCoverFlight.getState().gameId === gameId) useCoverFlight.setState({ landed: true });
    };
    return () => anim.cancel();
  }, [flight, gameId]);
  // posée : elle se fond dans le boîtier dès qu'il est dessiné (ou au bout de HOLD_MAX_MS)
  const [fading, setFading] = useState(false);
  useEffect(() => {
    if (!landed || fading) return;
    if (caseReady) { setFading(true); return; }
    const t = window.setTimeout(() => setFading(true), HOLD_MAX_MS);
    return () => window.clearTimeout(t);
  }, [landed, caseReady, fading]);
  useEffect(() => {
    const el = img.current;
    if (!fading || !el) return;
    const anim = el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 260, easing: "cubic-bezier(0.4, 0, 0.2, 1)", fill: "forwards" });
    anim.onfinish = () => { setFlight(null); setFading(false); setLanded(false); };
    return () => anim.cancel();
  }, [fading]);

  if (!flight) return null;
  const { to } = flight;
  return createPortal(
    <img
      ref={img}
      src={flight.src}
      alt=""
      aria-hidden
      draggable={false}
      className="pointer-events-none fixed z-[250] rounded-[0.7rem] object-cover shadow-[0_24px_48px_-16px_rgba(40,20,30,0.55)] will-change-transform"
      style={{ left: to.left, top: to.top, width: to.width, height: to.height, transformOrigin: "0 0", transform: flightTransform(flight.from, 0, 0) }}
    />,
    document.body,
  );
}

/** Ressort du vol (raideur 210, amortissement 26, masse 0,9 : presque critique), de 0 à 1. */
function flightSpring(t: number): number {
  const k = 210, c = 26, m = 0.9;
  const w = Math.sqrt(k / m), z = c / (2 * Math.sqrt(k * m));
  const wd = w * Math.sqrt(1 - z * z);
  return 1 - Math.exp(-z * w * t) * (Math.cos(wd * t) + ((z * w) / wd) * Math.sin(wd * t));
}

function flightTransform(from: Flight["from"], p: number, rotate: number): string {
  const q = 1 - p;
  return `translate(${from.x * q}px, ${from.y * q}px) scale(${from.sx + (1 - from.sx) * p}, ${from.sy + (1 - from.sy) * p}) rotate(${rotate}deg)`;
}

/** Images clés du vol : ressort sur la place et la taille, petite bascule (-1,5°) à mi-course. */
export function flightKeyframes(from: Flight["from"], steps = 40): Keyframe[] {
  const out: Keyframe[] = [];
  for (let i = 0; i <= steps; i++) {
    const u = i / steps;
    const p = i === steps ? 1 : flightSpring((u * FLIGHT_MS) / 1000);
    // bascule : 0 → -1,5° → 0, courbe douce
    const rotate = -1.5 * Math.sin(Math.PI * Math.min(1, u / 0.9));
    out.push({ offset: u, transform: i === steps ? "none" : flightTransform(from, p, +rotate.toFixed(3)) });
  }
  return out;
}
