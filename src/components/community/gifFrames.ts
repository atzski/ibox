import type { StickerSource } from "./drawing";

/** Images gardées d'un GIF : assez pour choisir sa pose, sans tenir des centaines d'images en mémoire. */
const MAX_FRAMES = 90;

type Decoded = { image: VideoFrame; complete: boolean };
type Decoder = {
  tracks: { ready: Promise<void>; selectedTrack: { frameCount: number } | null };
  decode: (o: { frameIndex: number }) => Promise<Decoded>;
  close: () => void;
};
type DecoderCtor = new (init: { data: ArrayBuffer | ReadableStream; type: string }) => Decoder;

/**
 * Décode un GIF animé (ou une image fixe) en images prêtes à dessiner. Le WebView2 de Windows
 * sait lire chaque image d'un GIF (ImageDecoder) ; sans lui, seule la première est gardée.
 */
export async function decodeSticker(bytes: ArrayBuffer, type: string): Promise<StickerSource> {
  const Ctor = (globalThis as unknown as { ImageDecoder?: DecoderCtor }).ImageDecoder;
  if (Ctor && type === "image/gif") {
    let dec: Decoder | null = null;
    try {
      dec = new Ctor({ data: bytes, type });
      await dec.tracks.ready;
      const count = Math.max(1, dec.tracks.selectedTrack?.frameCount ?? 1);
      // GIF très long : une image sur `step`, pour garder toute l'animation dans la limite
      const step = Math.ceil(count / MAX_FRAMES);
      const frames: ImageBitmap[] = [];
      const delays: number[] = [];
      for (let i = 0; i < count; i += step) {
        const { image } = await dec.decode({ frameIndex: i });
        // durée en microsecondes ; une image gardée sur `step` dure d'autant plus
        delays.push(((image.duration ?? 80_000) / 1000) * step);
        try { frames.push(await createImageBitmap(image)); } finally { image.close(); }
      }
      if (frames.length) return { frames, width: frames[0].width, height: frames[0].height, delays };
    } catch {
      // repli : l'image fixe ci-dessous
    } finally {
      dec?.close();
    }
  }
  const still = await createImageBitmap(new Blob([bytes], { type }));
  return { frames: [still], width: still.width, height: still.height };
}

/** Type d'image d'après ses premiers octets (GIF, PNG, JPEG, WebP). */
export function sniffType(bytes: ArrayBuffer): string | null {
  const b = new Uint8Array(bytes.slice(0, 12));
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return "image/gif";
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return "image/webp";
  return null;
}
