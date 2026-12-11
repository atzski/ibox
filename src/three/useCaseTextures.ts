import { useEffect, useRef, useState } from "react";
import { useThree } from "@react-three/fiber";
import { SRGBColorSpace, Texture } from "three";
import type { Game } from "@/domain/types";
import { artKey, forgetArtCanvas, paintCaseFaces, type ArtDims, type ArtFace } from "@/art/covers";
import { useGraphics } from "@/services/budget";
import { useAttention } from "@/services/attention";
import type { CaseSpec } from "./cases/caseSpecs";

type CaseFace = "front" | "back" | "spine" | "disc" | "label";
export type CaseTextures = Record<CaseFace, Texture>;

type CachedTextures = {
  pending: Promise<CaseTextures>;
  ready?: CaseTextures;
  users: number;
  /** Copie en mémoire graphique possiblement présente (libérée par `releaseGpu`, renvoyée au prochain affichage). */
  onGpu: boolean;
  forget: () => void;
};
/** Ordre d'insertion = ordre d'usage (une entrée relue est replacée à la fin). */
const cache = new Map<string, CachedTextures>();

/*
 * Jeux de textures gardés hors de l'écran (boîtiers démontés), au-delà desquels les plus anciens
 * sont libérés : ~8 Mo d'images par boîtier (~4 Mo au palier allégé), plus leur copie en mémoire
 * graphique tant qu'elle n'est pas rendue. Le plafond est celui du palier, `graphics.keep`
 * (`services/graphics.ts` : 8, 6 allégé, 4, 2 ; moins avec peu de mémoire sur Android), lu à chaque
 * rendu des boîtiers. Sans plafond, parcourir 120 boîtiers gardait 1,5 Go (docs/HANDHELD.md).
 * L'étagère garde déjà montés dix boîtiers de chaque côté : ceux-ci ne servent qu'à un retour de
 * plus de dix places (32 auparavant, ~250 Mo d'images pour rien).
 */
/**
 * Parmi eux, ceux qui gardent aussi leur copie en mémoire graphique (les derniers sortis de
 * l'écran, qui y reviennent au premier pas en arrière sans renvoi d'images). Les autres ne
 * gardent que leurs images : renvoyées à la carte graphique s'ils reviennent.
 */
export const KEEP_ON_GPU = 4;
let keepUnused = 8;

type PruneEntry = { users: number; ready: boolean; onGpu: boolean };

/**
 * Sort des jeux de textures, du plus ancien au plus récent (pur, testé) : les inutilisés au-delà
 * de `keep` sont libérés (`free`) ; parmi ceux qui restent, seuls les `keepOnGpu` plus récents
 * gardent leur copie graphique (`gpu` : copie à rendre).
 */
export function planPrune(entries: PruneEntry[], keep: number, keepOnGpu = KEEP_ON_GPU): { free: number[]; gpu: number[] } {
  let unused = entries.filter((e) => e.users === 0 && e.ready).length;
  const free: number[] = [];
  const gpu: number[] = [];
  entries.forEach((e, i) => {
    if (e.users > 0 || !e.ready) return;
    // `unused` : inutilisés restants, celui-ci compris (son rang depuis le plus récent)
    if (unused > keep) free.push(i);
    else if (unused > keepOnGpu && e.onGpu) gpu.push(i);
    unused--;
  });
  return { free, gpu };
}

/** Libère les jeux de textures inutilisés les plus anciens au-delà de `keep`. Renvoie le nombre libéré. */
export function pruneCaseTextures(keep = keepUnused): number {
  const entries = [...cache];
  const plan = planPrune(entries.map(([, e]) => ({ users: e.users, ready: !!e.ready, onGpu: e.onGpu })), keep);
  for (const i of plan.gpu) releaseGpu(entries[i][1]);
  for (const i of plan.free) {
    const [key, e] = entries[i];
    Object.values(e.ready!).forEach(disposeTexture);
    e.forget();
    cache.delete(key);
  }
  return plan.free.length;
}

/** Copie graphique d'un jeu de textures libérée ; ses images restent, three.js les renverra s'il est réaffiché. */
function releaseGpu(e: CachedTextures) {
  if (e.ready) Object.values(e.ready).forEach((t) => t.dispose());
  e.onGpu = false;
}

/**
 * Interface en veille (partie en cours, fenêtre masquée) : rien n'est dessiné, et le jeu a besoin
 * de la mémoire graphique (partagée avec le processeur sur Steam Deck et consoles PC). Tous les
 * jeux inutilisés partent, et les boîtiers montés rendent leur copie graphique : renvoyée à la
 * première image après le réveil. Renvoie le nombre de jeux libérés.
 */
/** Délai entre l'endormissement de l'interface et la libération (scènes arrêtées entre-temps). */
export const SLEEP_RELEASE_MS = 1500;

export function sleepCaseTextures(): number {
  const freed = pruneCaseTextures(0);
  for (const e of cache.values()) if (e.onGpu) releaseGpu(e);
  return freed;
}

/** Libère une texture et, peinte par le worker, son image (`ImageBitmap`, mémoire hors du tas). */
function disposeTexture(t: Texture) {
  t.dispose();
  const image = t.image as { close?: () => void } | null;
  if (typeof ImageBitmap !== "undefined" && image instanceof ImageBitmap) image.close();
}

/** Jeux de textures en cache (mesures, tests). */
export const caseTextureStats = () => ({ entries: cache.size, inUse: [...cache.values()].filter((e) => e.users > 0).length, onGpu: [...cache.values()].filter((e) => e.onGpu).length });

/** Dimensions des textures d'après les proportions réelles du boîtier. */
function faceDims(spec: CaseSpec, k: number): Record<CaseFace, ArtDims | undefined> {
  const { width: W, height: H, depth: D } = spec;
  const landscape = W > H;
  const fw = Math.round((landscape ? 1024 : 800) * k);
  const front: ArtDims = { w: fw, h: Math.round((fw * H) / W) };
  const sh = Math.round(1124 * k);
  const spine: ArtDims = { w: Math.max(64, Math.min(768, Math.round((sh * D) / H))), h: sh };
  let label: ArtDims | undefined;
  if (spec.model === "box") {
    const c = spec.cartridge;
    const lw = c.label[2] * c.width;
    const lh = c.label[3] * c.height;
    const w = Math.round(512 * k);
    label = { w, h: Math.round((w * lh) / lw) };
  } else if (spec.media.type === "card") {
    const w = Math.round(512 * k);
    label = { w, h: Math.round((w * spec.media.height * 0.7) / (spec.media.width * 0.86)) };
  }
  return { front, back: front, spine, disc: undefined, label };
}

/**
 * Textures d'un boîtier, générées une seule fois par jeu, par modèle et par
 * niveau de détail. L'inspection (un seul boîtier, vu de près, souvent en plein
 * écran) utilise des textures 1,6 fois plus fines que l'étagère (des dizaines
 * de boîtiers vus de loin). `null` tant qu'elles se préparent.
 */
export type TextureDetail = "shelf" | "inspect" | "vitrine";

/**
 * Vitrine de l'accueil : la même rangée dans une case de l'accueil, deux fois plus petite à
 * l'écran que l'étagère. Ses faces sont deux fois moins fines (quatre fois moins de mémoire) :
 * une jaquette de 400 px de large pour un boîtier d'environ 250 px de haut à l'écran.
 */
export const VITRINE_SCALE = 0.5;

/** Échelle des faces pour un niveau de détail (pur, testé). */
export function textureScale(detail: TextureDetail, g: { textures: number; inspectTextures: number }): number {
  return detail === "inspect" ? g.inspectTextures : detail === "vitrine" ? +(g.textures * VITRINE_SCALE).toFixed(3) : g.textures;
}

export function useCaseTextures(game: Game, spec: CaseSpec, detail: TextureDetail = "shelf"): CaseTextures | null {
  const gl = useThree((s) => s.gl);
  // palier allégé (Steam Deck) : faces de 560 px au lieu de 800 sur l'étagère, ×1,1 au lieu de ×1,6 en fiche
  const graphics = useGraphics();
  const k = textureScale(detail, graphics);
  keepUnused = graphics.keep;
  const key = `${artKey(game)}|${spec.kind}|${spec.width}x${spec.height}|${detail}|${k}`;
  const [, setResolved] = useState<CaseTextures>();
  // le jeu n'est lu que pour peindre un jeu de textures absent du cache : un objet relu (bibliothèque
  // rechargée) pour les mêmes images ne relâche pas ses textures. Sinon, rendues un instant, elles
  // pouvaient être libérées par le tri (les plus anciennes d'abord), puis repeintes : le boîtier
  // disparaissait le temps de la peinture.
  const latest = useRef(game);
  latest.current = game;

  useEffect(() => {
    let alive = true;
    let entry = cache.get(key);
    const game = latest.current;
    if (!entry) {
      const anisotropy = Math.min(detail === "inspect" ? 16 : 8, gl.capabilities.getMaxAnisotropy());
      const dims = faceDims(spec, k);
      const faces: CaseFace[] = ["front", "back", "spine", "disc", "label"];
      // carte de jeu : étiquette autocollante dédiée ; cartouche : étiquette classique
      // PC : face avant habillée en boîtier DVD-ROM (la vignette de la bibliothèque reste nue)
      const art = (f: CaseFace): ArtFace =>
        f === "label" && spec.model === "keep" && spec.media.type === "card" ? "cardLabel"
          : f === "front" && spec.kind === "pc" ? "caseFront"
          : (f as ArtFace);
      // peintes hors du fil principal quand c'est possible (art/paintWorker.ts) : images déjà
      // retournées pour WebGL ; sinon canevas du fil principal, comme une CanvasTexture
      const pending = paintCaseFaces(game, faces.map((f) => ({ face: art(f), dims: dims[f] }))).then(({ flipped, images }) => {
        const out = {} as CaseTextures;
        images.forEach((image, i) => {
          const t = new Texture(image);
          t.flipY = !flipped;
          t.colorSpace = SRGBColorSpace;
          t.anisotropy = anisotropy;
          t.needsUpdate = true;
          out[faces[i]] = t;
        });
        return out;
      });
      // les canevas de ces dimensions ne servent qu'à ces textures : libérés avec elles
      const forget = () => faces.forEach((f) => forgetArtCanvas(game, art(f), dims[f]));
      const created: CachedTextures = { pending, users: 0, onGpu: true, forget };
      cache.set(key, created);
      void pending.then((textures) => { created.ready = textures; }, () => { cache.delete(key); });
      entry = created;
    } else {
      // relu : redevient le plus récent
      cache.delete(key);
      cache.set(key, entry);
    }
    const held = entry;
    held.users++;
    // affiché : three.js renvoie ses images à la carte graphique s'il les avait rendues
    held.onGpu = true;
    if (!held.ready) void held.pending.then((t) => { if (alive) setResolved(t); }, () => undefined);
    return () => {
      alive = false;
      held.users--;
      if (held.users === 0) pruneCaseTextures();
    };
  }, [gl, spec, detail, key, k]);

  return cache.get(key)?.ready ?? null;
}

// veille de l'interface : la mémoire graphique est rendue au jeu. Un peu après l'endormissement :
// les scènes doivent d'abord s'être arrêtées, sinon leur dernière image renvoie aussitôt les textures
let wasAsleep = false;
let sleepTimer: ReturnType<typeof setTimeout> | undefined;
useAttention.subscribe((a) => {
  if (a.asleep && !wasAsleep) sleepTimer = setTimeout(() => { if (useAttention.getState().asleep) sleepCaseTextures(); }, SLEEP_RELEASE_MS);
  if (!a.asleep) clearTimeout(sleepTimer);
  wasAsleep = a.asleep;
});
