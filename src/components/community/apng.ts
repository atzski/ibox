/**
 * PNG animé (APNG) assemblé à partir d'images PNG ordinaires (celles de `canvas.toBlob`).
 * Un APNG commence comme un PNG : le serveur l'accepte tel quel et toute balise image de
 * Chromium (WebView2) l'anime, chez tous les joueurs, sans rien changer d'autre.
 *
 * La première image couvre toute la toile ; les suivantes peuvent n'en couvrir qu'une zone
 * (celle des GIF), posée par-dessus la précédente, ce qui garde le fichier léger.
 */

export interface ApngFrame {
  /** PNG complet de cette image (sa taille donne celle de la zone). */
  png: Uint8Array;
  /** Position de la zone dans la toile (0, 0 pour la première image). */
  x: number;
  y: number;
  /** Durée d'affichage en millisecondes. */
  delay: number;
}

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

export interface Chunk { type: string; data: Uint8Array }

/** Morceaux d'un PNG, dans l'ordre (signature vérifiée). */
export function chunks(png: Uint8Array): Chunk[] {
  if (png.length < 8 || SIGNATURE.some((b, i) => png[i] !== b)) throw new Error("apng: invalid png");
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  const out: Chunk[] = [];
  for (let at = 8; at + 12 <= png.length;) {
    const length = view.getUint32(at);
    const type = String.fromCharCode(png[at + 4], png[at + 5], png[at + 6], png[at + 7]);
    out.push({ type, data: png.subarray(at + 8, at + 8 + length) });
    at += 12 + length;
    if (type === "IEND") break;
  }
  return out;
}

/** Vrai si le PNG est animé (morceau acTL avant les données). */
export function isApng(png: Uint8Array): boolean {
  try {
    for (const c of chunks(png)) {
      if (c.type === "acTL") return true;
      if (c.type === "IDAT") return false;
    }
  } catch { /* pas un PNG */ }
  return false;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

function u32(...values: number[]) {
  const out = new Uint8Array(values.length * 4);
  const view = new DataView(out.buffer);
  values.forEach((v, i) => view.setUint32(i * 4, v));
  return out;
}

function frameControl(seq: number, width: number, height: number, x: number, y: number, delay: number) {
  const data = new Uint8Array(26);
  const view = new DataView(data.buffer);
  view.setUint32(0, seq);
  view.setUint32(4, width);
  view.setUint32(8, height);
  view.setUint32(12, x);
  view.setUint32(16, y);
  // délai en millisecondes : numérateur sur 1000, borné à 65 s
  view.setUint16(20, Math.max(1, Math.min(65535, Math.round(delay))));
  view.setUint16(22, 1000);
  data[24] = 0; // dispose : garder l'image
  data[25] = 0; // blend : remplacer la zone
  return data;
}

function size(ihdr: Uint8Array) {
  const view = new DataView(ihdr.buffer, ihdr.byteOffset, ihdr.byteLength);
  return { width: view.getUint32(0), height: view.getUint32(4) };
}

/** Assemble les images en un PNG animé qui tourne en boucle. */
export function assembleApng(frames: ApngFrame[]): Uint8Array {
  if (!frames.length) throw new Error("apng: no frame");
  const first = chunks(frames[0].png);
  const ihdr = first.find((c) => c.type === "IHDR");
  if (!ihdr) throw new Error("apng: invalid png");
  const canvas = size(ihdr.data);
  const parts: Uint8Array[] = [Uint8Array.from(SIGNATURE), chunk("IHDR", ihdr.data), chunk("acTL", u32(frames.length, 0))];
  let seq = 0;
  frames.forEach((frame, i) => {
    const list = i === 0 ? first : chunks(frame.png);
    const header = list.find((c) => c.type === "IHDR");
    if (!header) throw new Error("apng: invalid png");
    const { width, height } = size(header.data);
    // même profondeur, couleurs, compression, filtre et entrelacement que la première image
    if (header.data.subarray(8, 13).some((b, k) => b !== ihdr.data[8 + k])) throw new Error("apng: frame format differs");
    if (i === 0 && (width !== canvas.width || height !== canvas.height || frame.x || frame.y)) throw new Error("apng: first frame must cover the canvas");
    if (frame.x + width > canvas.width || frame.y + height > canvas.height) throw new Error("apng: frame outside the canvas");
    parts.push(chunk("fcTL", frameControl(seq++, width, height, frame.x, frame.y, frame.delay)));
    for (const c of list) {
      if (c.type !== "IDAT") continue;
      if (i === 0) parts.push(chunk("IDAT", c.data));
      else {
        const data = new Uint8Array(4 + c.data.length);
        new DataView(data.buffer).setUint32(0, seq++);
        data.set(c.data, 4);
        parts.push(chunk("fdAT", data));
      }
    }
  });
  parts.push(chunk("IEND", new Uint8Array(0)));
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}
