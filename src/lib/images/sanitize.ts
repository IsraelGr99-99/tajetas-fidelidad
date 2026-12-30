import "server-only";
import type { Sharp, SharpOptions } from "sharp";

/**
 * Convierte bytes no confiables en una imagen REHECHA (H-14, ADR-037).
 *
 * El archivo original nunca se guarda: se decodifican sus píxeles y se codifica uno
 * nuevo. Así no sobreviven los metadatos (EXIF, GPS, XMP) ni los datos añadidos
 * antes, dentro o después de la imagen. No hace red ni registra contenido.
 */
export const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
/** Cabe una foto de 24 MP; por encima se trata como bomba de descompresión. */
export const MAX_IMAGE_PIXELS = 25_000_000;
/** Google Wallet recomienda al menos 660×660 px y proporción 1:1. */
export const LOGO_SIZE = 660;
export const PHOTO_MAX_SIDE = 1200;
const TIMEOUT_SECONDS = 15;

export type ImageKind = "logo" | "photo";
export type ImageRejection = "too_large" | "unsupported" | "type_mismatch" | "animated" | "too_many_pixels" | "corrupt" | "unavailable";
export type SafeImage = { bytes: Buffer; contentType: "image/png" | "image/webp"; extension: "png" | "webp" };
export type SanitizeResult = { ok: true; image: SafeImage } | { ok: false; reason: ImageRejection };

type InputFormat = "jpeg" | "png" | "webp";

function ascii(bytes: Uint8Array, start: number, end: number): string {
  return String.fromCharCode(...bytes.subarray(start, end));
}

/** Formato según la firma real. Lista cerrada: SVG, GIF, TIFF, AVIF, PDF, etc. quedan fuera. */
function sniffFormat(bytes: Uint8Array): InputFormat | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpeg";
  if (bytes.length >= 8 && [137, 80, 78, 71, 13, 10, 26, 10].every((value, index) => bytes[index] === value)) return "png";
  if (bytes.length >= 12 && ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 12) === "WEBP") return "webp";
  return null;
}

/** El decodificador de PNG lee solo el primer cuadro y no avisa que es APNG: se busca `acTL` antes de `IDAT`. */
function isAnimatedPng(bytes: Uint8Array): boolean {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let offset = 8; offset + 8 <= bytes.length; ) {
    const type = ascii(bytes, offset + 4, offset + 8);
    if (type === "acTL") return true;
    if (type === "IDAT" || type === "IEND") return false;
    offset += 12 + view.getUint32(offset);
  }
  return false;
}

/** Se carga al usarse: si faltara el binario de la plataforma, solo fallan las subidas y no toda la consola. */
async function loadSharp() {
  try {
    return (await import("sharp")).default;
  } catch {
    console.error("sharp no está disponible en este servidor: no se pueden procesar imágenes.");
    return null;
  }
}

function encode(pipeline: Sharp, kind: ImageKind): Sharp {
  if (kind === "logo") {
    return pipeline
      .ensureAlpha()
      .resize(LOGO_SIZE, LOGO_SIZE, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .png({ compressionLevel: 9 });
  }
  return pipeline.resize(PHOTO_MAX_SIDE, PHOTO_MAX_SIDE, { fit: "inside", withoutEnlargement: true }).webp({ quality: 82 });
}

export async function sanitizeImage(bytes: Uint8Array, declaredType: string, kind: ImageKind): Promise<SanitizeResult> {
  if (bytes.length > MAX_IMAGE_BYTES) return { ok: false, reason: "too_large" };
  const format = sniffFormat(bytes);
  if (!format) return { ok: false, reason: "unsupported" };
  if (declaredType !== `image/${format}`) return { ok: false, reason: "type_mismatch" };
  if (format === "png" && isAnimatedPng(bytes)) return { ok: false, reason: "animated" };

  const sharp = await loadSharp();
  if (!sharp) return { ok: false, reason: "unavailable" };

  // `failOn: "warning"` es el nivel que sharp recomienda para entrada no confiable.
  const options: SharpOptions = { failOn: "warning", limitInputPixels: MAX_IMAGE_PIXELS, autoOrient: true };
  try {
    // Solo lee la cabecera. El límite se revisa aquí para poder explicarlo y sharp lo vuelve a aplicar al decodificar.
    const metadata = await sharp(bytes, { ...options, limitInputPixels: false }).metadata();
    if (metadata.format !== format) return { ok: false, reason: "unsupported" };
    if ((metadata.pages ?? 1) > 1) return { ok: false, reason: "animated" };
    if (metadata.width * metadata.height > MAX_IMAGE_PIXELS) return { ok: false, reason: "too_many_pixels" };

    // sharp convierte a sRGB y descarta todos los metadatos si no se pide conservarlos.
    const output = await encode(sharp(bytes, options).timeout({ seconds: TIMEOUT_SECONDS }), kind).toBuffer();
    return {
      ok: true,
      image: kind === "logo"
        ? { bytes: output, contentType: "image/png", extension: "png" }
        : { bytes: output, contentType: "image/webp", extension: "webp" },
    };
  } catch {
    return { ok: false, reason: "corrupt" };
  }
}

export const IMAGE_REJECTION_MESSAGES: Record<ImageRejection, string> = {
  too_large: "La imagen debe pesar 2 MB o menos.",
  unsupported: "El archivo no es una imagen JPG, PNG o WebP válida.",
  type_mismatch: "El contenido del archivo no coincide con su tipo. Guárdalo de nuevo como JPG, PNG o WebP.",
  animated: "No se aceptan imágenes animadas. Usa una imagen fija.",
  too_many_pixels: "La imagen tiene demasiados píxeles (máximo 25 megapíxeles). Redúcela e intenta de nuevo.",
  corrupt: "La imagen está dañada o incompleta. Prueba con otra.",
  unavailable: "El servidor no puede procesar imágenes en este momento. Avisa al administrador.",
};
