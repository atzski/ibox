/**
 * Photo de l'accueil faite dans la page même (docs/ANDROID.md §39) : là où iBox ne sait pas
 * photographier sa fenêtre (`capabilities().capture` faux : Android, Linux), et sur l'écran du bas
 * de la Thor, qui n'est pas une fenêtre du PC. La page est repeinte dans un canvas, dans l'ordre du
 * document : fonds et couleurs des blocs, images, icônes, canvas (vitrine 3D, jaquettes), textes.
 *
 * Seules les images de la page elle-même (`blob:`, `data:`, même origine) sont reprises : une image
 * d'un autre site rendrait le canvas illisible ; sa place reste à la couleur de sa case. Le rendu est
 * fidèle aux couleurs, aux images et aux textes, sans les flous, ombres et dégradés fins de l'écran.
 */

/** Aperçu et miniature JPEG, comme la capture de la fenêtre (`home_snapshot`). */
export interface HomePhoto { preview: Uint8Array; thumb: Uint8Array }

const PREVIEW = { width: 1280, bytes: 400 * 1024 };
const THUMB = { width: 480, bytes: 200 * 1024 };

/** Adresse lisible par un canvas sans le « salir » (même origine, blob:, data:). */
export function paintable(src: string, origin = location.origin): boolean {
  if (!src) return false;
  if (src.startsWith("data:") || src.startsWith("blob:")) return true;
  try {
    return new URL(src, origin).origin === origin;
  } catch {
    return false;
  }
}

/** Première couleur d'un fond : couleur unie, ou premier arrêt d'un dégradé. */
export function firstColor(background: string): string | null {
  const m = /(rgba?\([^)]*\)|color\([^)]*\)|#[0-9a-f]{3,8}\b)/i.exec(background);
  if (!m) return null;
  return transparent(m[1]) ? null : m[1];
}

function transparent(color: string): boolean {
  if (!color || color === "transparent") return true;
  const a = /rgba\([^,]+,[^,]+,[^,]+,\s*([\d.]+)\)/.exec(color) ?? /\/\s*([\d.]+)\s*\)$/.exec(color);
  return !!a && Number(a[1]) === 0;
}

/** Rayon d'un coin (première valeur de `border-radius`), borné à la moitié du bloc. */
function radiusOf(style: CSSStyleDeclaration, w: number, h: number): number {
  const r = parseFloat(style.borderTopLeftRadius) || 0;
  return Math.max(0, Math.min(r, w / 2, h / 2));
}

/** Où dessiner une image de `iw`×`ih` dans `w`×`h` selon `object-fit`. */
export function fitBox(fit: string, iw: number, ih: number, w: number, h: number): { x: number; y: number; w: number; h: number } {
  if (fit === "fill" || !iw || !ih) return { x: 0, y: 0, w, h };
  const k = fit === "contain" || fit === "scale-down" ? Math.min(w / iw, h / ih) : Math.max(w / iw, h / ih);
  const dw = iw * k;
  const dh = ih * k;
  return { x: (w - dw) / 2, y: (h - dh) / 2, w: dw, h: dh };
}

/** Icône SVG en ligne → image (couleur du texte reportée, sans quoi elle serait noire). */
async function svgImage(svg: SVGSVGElement, color: string): Promise<HTMLImageElement | null> {
  const copy = svg.cloneNode(true) as SVGSVGElement;
  const r = svg.getBoundingClientRect();
  copy.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  copy.setAttribute("width", String(r.width));
  copy.setAttribute("height", String(r.height));
  const text = new XMLSerializer().serializeToString(copy).replace(/currentColor/g, color);
  // les icônes qui puisent dans une feuille de symboles (<use href="#…">) sont laissées de côté
  if (/<use\b/.test(text)) return null;
  const url = URL.createObjectURL(new Blob([text], { type: "image/svg+xml" }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } catch {
    return null;
  } finally {
    // l'image décodée garde ses pixels
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}

/** Opacité réelle d'un bloc : la sienne et celle de ses parents (voiles, fondus). */
let opacities = new WeakMap<Element, number>();
function opacityOf(el: Element | null): number {
  if (!el || el === document.documentElement) return 1;
  const hit = opacities.get(el);
  if (hit !== undefined) return hit;
  const own = Number(getComputedStyle(el).opacity);
  const value = (Number.isFinite(own) ? own : 1) * opacityOf(el.parentElement);
  opacities.set(el, value);
  return value;
}

/** Bloc visible à l'écran (hors fenêtres et éléments marqués `data-photo-skip`). */
function visible(el: Element, rect: DOMRect, vw: number, vh: number): boolean {
  if (rect.width < 1 || rect.height < 1 || rect.right < 0 || rect.bottom < 0 || rect.left > vw || rect.top > vh) return false;
  const check = (el as Element & { checkVisibility?: (o: object) => boolean }).checkVisibility;
  return !check || check.call(el, { opacityProperty: true, visibilityProperty: true });
}

/** Rectangle de découpe : le plus proche parent qui coupe ce qui dépasse (cases, rangées). */
function clipOf(el: Element): { rect: DOMRect; radius: number } | null {
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    const s = getComputedStyle(p);
    if (s.overflowX !== "visible" || s.overflowY !== "visible" || s.clipPath !== "none" || /paint|strict|content/.test(s.contain)) {
      const rect = p.getBoundingClientRect();
      return { rect, radius: radiusOf(s, rect.width, rect.height) };
    }
  }
  return null;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  if (r > 0 && typeof ctx.roundRect === "function") ctx.roundRect(x, y, w, h, r);
  else ctx.rect(x, y, w, h);
}

/** Repeint la page (la partie à l'écran) dans un canvas de `width` pixels de large. */
async function paintPage(width: number, withCanvases: boolean): Promise<HTMLCanvasElement> {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const k = width / vw;
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(vw * k);
  canvas.height = Math.round(vh * k);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas");
  ctx.scale(k, k);
  opacities = new WeakMap();
  const root = getComputedStyle(document.documentElement);
  ctx.fillStyle = firstColor(getComputedStyle(document.body).backgroundColor) ?? firstColor(root.backgroundColor) ?? "#201c26";
  ctx.fillRect(0, 0, vw, vh);

  // icônes SVG préparées d'abord (chargement asynchrone), dessinées ensuite à leur place
  const icons = new Map<Element, HTMLImageElement | null>();
  const svgs = [...document.body.querySelectorAll("svg")].filter((s) => !s.closest("svg svg, [data-photo-skip], [aria-modal='true']")).slice(0, 240);
  await Promise.all(svgs.map(async (s) => {
    const rect = s.getBoundingClientRect();
    if (!visible(s, rect, vw, vh)) return;
    icons.set(s, await svgImage(s, getComputedStyle(s).color));
  }));

  // le reste, d'un trait, à l'image suivante : les canvas 3D viennent d'être dessinés
  await new Promise<void>((resolve) => nextFrame(() => {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => {
        if (n.nodeType === Node.ELEMENT_NODE) {
          const el = n as Element;
          if (el.matches("script, style, template, [data-photo-skip], [aria-modal='true']")) return NodeFilter.FILTER_REJECT;
          // dans une icône : elle est dessinée d'un bloc
          if (el.closest("svg") && el.tagName.toLowerCase() !== "svg") return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      try {
        if (n.nodeType === Node.TEXT_NODE) paintText(ctx, n as Text, vw, vh);
        else paintElement(ctx, n as Element, vw, vh, icons, withCanvases);
      } catch {
        // un bloc illisible n'empêche pas la photo
      }
    }
    resolve();
  }));
  return canvas;
}

function withClip(ctx: CanvasRenderingContext2D, el: Element, draw: () => void) {
  const clip = clipOf(el);
  ctx.save();
  if (clip) {
    roundRect(ctx, clip.rect.left, clip.rect.top, clip.rect.width, clip.rect.height, clip.radius);
    ctx.clip();
  }
  try {
    draw();
  } finally {
    ctx.restore();
  }
}

function paintElement(ctx: CanvasRenderingContext2D, el: Element, vw: number, vh: number, icons: Map<Element, HTMLImageElement | null>, withCanvases: boolean) {
  const rect = el.getBoundingClientRect();
  if (!visible(el, rect, vw, vh)) return;
  const s = getComputedStyle(el);
  const r = radiusOf(s, rect.width, rect.height);
  const tag = el.tagName.toLowerCase();
  const opacity = opacityOf(el);
  if (opacity < 0.02) return;

  withClip(ctx, el, () => {
    ctx.globalAlpha = opacity;
    // flou, luminosité, saturation : le canvas comprend la même écriture que le CSS
    if (s.filter && s.filter !== "none") ctx.filter = s.filter;
    // fond : couleur unie, sinon première couleur du dégradé
    const fill = !transparent(s.backgroundColor) ? s.backgroundColor : s.backgroundImage !== "none" ? firstColor(s.backgroundImage) : null;
    if (fill) {
      ctx.fillStyle = fill;
      roundRect(ctx, rect.left, rect.top, rect.width, rect.height, r);
      ctx.fill();
    }
    // image de fond de la page elle-même (fond de l'accueil, jaquettes en fond de case)
    const bg = /url\("?([^")]+)"?\)/.exec(s.backgroundImage)?.[1];
    if (bg && paintable(bg)) {
      const img = bgImages.get(bg);
      if (img?.complete && img.naturalWidth) {
        ctx.save();
        roundRect(ctx, rect.left, rect.top, rect.width, rect.height, r);
        ctx.clip();
        const box = fitBox(s.backgroundSize === "contain" ? "contain" : "cover", img.naturalWidth, img.naturalHeight, rect.width, rect.height);
        ctx.drawImage(img, rect.left + box.x, rect.top + box.y, box.w, box.h);
        ctx.restore();
      } else if (!bgImages.has(bg)) {
        // chargée pour la prochaine photo (le fond est presque toujours déjà en cache)
        const pre = new Image();
        pre.src = bg;
        bgImages.set(bg, pre);
      }
    }
    // bordure pleine (contour des cases, pastilles)
    const bw = parseFloat(s.borderTopWidth) || 0;
    if (bw >= 1 && s.borderTopStyle !== "none" && !transparent(s.borderTopColor)) {
      ctx.strokeStyle = s.borderTopColor;
      ctx.lineWidth = bw;
      roundRect(ctx, rect.left + bw / 2, rect.top + bw / 2, rect.width - bw, rect.height - bw, Math.max(0, r - bw / 2));
      ctx.stroke();
    }

    let source: CanvasImageSource | null = null;
    let iw = 0;
    let ih = 0;
    if (tag === "img") {
      const img = el as HTMLImageElement;
      if (img.complete && img.naturalWidth && paintable(img.currentSrc || img.src)) {
        source = img;
        iw = img.naturalWidth;
        ih = img.naturalHeight;
      }
    } else if (tag === "canvas" && withCanvases) {
      const c = el as HTMLCanvasElement;
      source = c;
      iw = c.width;
      ih = c.height;
    } else if (tag === "video") {
      const v = el as HTMLVideoElement;
      if (v.readyState >= 2 && paintable(v.currentSrc)) {
        source = v;
        iw = v.videoWidth;
        ih = v.videoHeight;
      }
    } else if (tag === "svg") {
      const img = icons.get(el);
      if (img) {
        source = img;
        iw = rect.width;
        ih = rect.height;
      }
    }
    if (source) {
      ctx.save();
      roundRect(ctx, rect.left, rect.top, rect.width, rect.height, r);
      ctx.clip();
      const box = fitBox(tag === "canvas" || tag === "svg" ? "fill" : s.objectFit, iw, ih, rect.width, rect.height);
      ctx.drawImage(source, rect.left + box.x, rect.top + box.y, box.w, box.h);
      ctx.restore();
    }
  });
}

const bgImages = new Map<string, HTMLImageElement>();

function paintText(ctx: CanvasRenderingContext2D, node: Text, vw: number, vh: number) {
  const text = node.data;
  if (!text.trim()) return;
  const parent = node.parentElement;
  if (!parent) return;
  const s = getComputedStyle(parent);
  // texte masqué (lecteurs d'écran seulement : bloc d'un pixel)
  if (s.visibility !== "visible" || transparent(s.color) || parent.getBoundingClientRect().width <= 1) return;
  const check = (parent as Element & { checkVisibility?: (o: object) => boolean }).checkVisibility;
  if (check && !check.call(parent, { opacityProperty: true, visibilityProperty: true })) return;
  const upper = s.textTransform === "uppercase";
  withClip(ctx, parent, () => {
    ctx.font = `${s.fontStyle} ${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
    ctx.fillStyle = s.color;
    ctx.textBaseline = "middle";
    ctx.globalAlpha = opacityOf(parent);
    if (s.textShadow && s.textShadow !== "none") {
      ctx.shadowColor = "rgba(0,0,0,0.45)";
      ctx.shadowBlur = 3;
      ctx.shadowOffsetY = 1;
    }
    // mot par mot : chaque mot à sa place, retours à la ligne et points de suspension compris
    const range = document.createRange();
    const words = /\S+/g;
    for (let m = words.exec(text); m; m = words.exec(text)) {
      range.setStart(node, m.index);
      range.setEnd(node, m.index + m[0].length);
      const r = range.getClientRects()[0];
      if (!r || r.width < 1 || r.bottom < 0 || r.top > vh || r.right < 0 || r.left > vw) continue;
      const word = upper ? m[0].toUpperCase() : m[0];
      ctx.fillText(word, r.left, r.top + r.height / 2, r.width + 2);
    }
    range.detach();
  });
}

/** Canvas → JPEG sous `bytes` octets (qualité abaissée au besoin). */
async function jpegUnder(source: HTMLCanvasElement, width: number, bytes: number): Promise<Uint8Array> {
  let canvas = source;
  if (source.width > width) {
    canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = Math.round(source.height * (width / source.width));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("canvas");
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  }
  for (const q of [0.86, 0.78, 0.68, 0.56, 0.45]) {
    const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/jpeg", q));
    if (!blob) throw new Error("jpeg");
    if (blob.size <= bytes) return new Uint8Array(await blob.arrayBuffer());
  }
  throw new Error("Aperçu trop lourd.");
}

/**
 * Photo de ce que montre la page (l'accueil à l'écran). Un canvas qui rendrait la photo illisible
 * (image d'un autre site dessinée dedans) : la photo est refaite sans les canvas.
 */
export async function photographPage(): Promise<HomePhoto> {
  for (const withCanvases of [true, false]) {
    const canvas = await paintPage(Math.max(PREVIEW.width, window.innerWidth), withCanvases);
    try {
      const preview = await jpegUnder(canvas, PREVIEW.width, PREVIEW.bytes);
      const thumb = await jpegUnder(canvas, THUMB.width, THUMB.bytes);
      return { preview, thumb };
    } catch (e) {
      if (!(e instanceof DOMException) || !withCanvases) throw e;
    }
  }
  throw new Error("La photo de l’accueil a échoué.");
}

/** Octets ↔ base64, pour passer d'un écran à l'autre en JSON. */
export function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function fromBase64(text: string): Uint8Array {
  const s = atob(text);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

/**
 * Image suivante, une seule fois. Une WebView en pause (écran du bas éteint, onglet caché) ne donne
 * plus d'images : la photo part quand même après 200 ms, avec les canvas 3D tels qu'ils sont.
 */
function nextFrame(run: () => void) {
  let done = false;
  const once = () => { if (done) return; done = true; run(); };
  requestAnimationFrame(once);
  window.setTimeout(once, 200);
}
