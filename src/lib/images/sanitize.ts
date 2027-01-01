import "server-only";
import type { Sharp, SharpOptions } from "sharp";
import { COVER, type CardImage, WIDE_LOGO } from "./sizes";

/**
 * Convierte bytes no confiables en una imagen REHECHA (H-14, ADR-037).
 *
 * El archivo original nunca se guarda: se decodifican sus píxeles y se codifica uno
 * nuevo. Así no sobreviven los metadatos (EXIF, GPS, XMP) ni los datos añadidos
 * antes, dentro o después de la imagen. No hace red ni registra contenido.
 */
export const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
/** Cabe una imagen de 24 MP; por encima se trata como bomba de descompresión. */
export const MAX_IMAGE_PIXELS = 25_000_000;
/** Google Wallet recomienda al menos 660×660 px y proporción 1:1. */
export const LOGO_SIZE = 660;
const TIMEOUT_SECONDS = 15;

export type ImageRejection = "too_large" | "unsupported" | "type_mismatch" | "animated" | "too_many_pixels" | "corrupt" | "unavailable";
export type SafeImage = { bytes: Buffer; contentType: "image/png"; extension: "png" };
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

const CLEAR = { r: 0, g: 0, b: 0, alpha: 0 };

/** PNG sin deformar. Los logotipos caben completos y con transparencia; la portada se recorta al centro. */
async function encode(pipeline: Sharp, kind: CardImage): Promise<Buffer> {
  // Con paleta de 256 colores una foto pesa cerca de la cuarta parte y nunca llega al límite del bucket: un byte por píxel.
  if (kind === "cover") return pipeline.flatten({ background: "#ffffff" }).resize({ ...COVER, fit: "cover" }).png({ palette: true, effort: 7 }).toBuffer();
  const size = kind === "wide_logo" ? WIDE_LOGO : { width: LOGO_SIZE, height: LOGO_SIZE };
  const resized = pipeline.ensureAlpha().resize({ ...size, fit: "contain", background: CLEAR });
  const output = await resized.clone().png({ compressionLevel: 9 }).toBuffer();
  return output.length <= MAX_IMAGE_BYTES ? output : resized.clone().png({ palette: true, effort: 7 }).toBuffer();
}

export async function sanitizeImage(bytes: Uint8Array, declaredType: string, kind: CardImage = "logo"): Promise<SanitizeResult> {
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
    const output = await encode(sharp(bytes, options).timeout({ seconds: TIMEOUT_SECONDS }), kind);
    return { ok: true, image: { bytes: output, contentType: "image/png", extension: "png" } };
  } catch {
    return { ok: false, reason: "corrupt" };
  }
}

export const IMAGE_REJECTION_MESSAGES: Record<ImageRejection, string> = {
  too_large: "La imagen debe pesar 2 MB o menos.",
  unsupported: "El archivo no es una imagen JPG, PNG o WebP válida.",
  type_mismatch: "El archivo no es lo que dice su nombre. Ábrelo y guárdalo otra vez como JPG, PNG o WebP.",
  animated: "No se aceptan imágenes animadas. Usa una imagen fija.",
  too_many_pixels: "La imagen es demasiado grande (más de 25 megapíxeles). Redúcela e inténtalo de nuevo.",
  corrupt: "La imagen está dañada o incompleta. Prueba con otra.",
  unavailable: "Por ahora no podemos recibir imágenes. Guarda tu diseño sin imágenes nuevas y avísanos para corregirlo.",
};
