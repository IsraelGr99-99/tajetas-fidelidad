/** Preparación del logotipo en el navegador (QA-02). Es comodidad: el servidor vuelve a validar todo (`sanitize.ts`). */
export const LOGO_TYPES = ["image/jpeg", "image/png", "image/webp"];
/** Mismos límites que el servidor. */
export const LOGO_MAX_BYTES = 2 * 1024 * 1024;
export const LOGO_MAX_PIXELS = 25_000_000;
/** Lado máximo al reducir: es el tamaño que guarda el servidor. En PNG sin comprimir ya cabe en el límite. */
export const LOGO_SIDE = 660;

export const LOGO_TYPE_MESSAGE = "Ese archivo no es una imagen JPG, PNG o WebP. Elige otra.";
export const LOGO_UNREADABLE_MESSAGE = "No pudimos abrir esa imagen: puede estar dañada o ser demasiado grande para este dispositivo. Prueba con otra.";
export const LOGO_FAILED_MESSAGE = "No se pudo guardar el diseño. Revisa tu conexión e inténtalo de nuevo; si elegiste una imagen, prueba con una más ligera.";

export const needsShrinking = (bytes: number, width: number, height: number) => bytes > LOGO_MAX_BYTES || width * height > LOGO_MAX_PIXELS;

/** Medidas que caben en el lado máximo sin deformar ni ampliar. */
export function fitLogo(width: number, height: number): { width: number; height: number } {
  const scale = Math.min(1, LOGO_SIDE / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

export type PreparedLogo = { ok: true; file: File; reduced: boolean } | { ok: false; message: string };

/** Deja pasar la imagen que ya cabe y reduce la que no, como una foto de celular. */
export async function prepareLogo(file: File): Promise<PreparedLogo> {
  if (!LOGO_TYPES.includes(file.type)) return { ok: false, message: LOGO_TYPE_MESSAGE };
  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    if (!needsShrinking(file.size, bitmap.width, bitmap.height)) return { ok: true, file, reduced: false };
    const canvas = document.createElement("canvas");
    Object.assign(canvas, fitLogo(bitmap.width, bitmap.height));
    const context = canvas.getContext("2d");
    if (!context) return { ok: false, message: LOGO_UNREADABLE_MESSAGE };
    context.imageSmoothingQuality = "high";
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!blob || blob.size > LOGO_MAX_BYTES) return { ok: false, message: LOGO_UNREADABLE_MESSAGE };
    return { ok: true, file: new File([blob], "logo.png", { type: "image/png" }), reduced: true };
  } catch {
    return { ok: false, message: LOGO_UNREADABLE_MESSAGE };
  } finally {
    bitmap?.close();
  }
}
