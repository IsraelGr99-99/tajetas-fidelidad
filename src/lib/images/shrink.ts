import { contrastRatio } from "@/domain/loyalty/branding";
import { COVER, WIDE_LOGO } from "./sizes";

/** Preparación de las imágenes en el navegador (QA-02, ADR-046). Es comodidad: el servidor vuelve a validar todo (`sanitize.ts`). */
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

/** Decodifica una imagen ya girada según su EXIF y la entrega; siempre libera la memoria. */
async function withBitmap<T extends { ok: true }>(file: File, work: (bitmap: ImageBitmap) => Promise<T>): Promise<T | { ok: false; message: string }> {
  if (!LOGO_TYPES.includes(file.type)) return { ok: false, message: LOGO_TYPE_MESSAGE };
  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    return await work(bitmap);
  } catch {
    return { ok: false, message: LOGO_UNREADABLE_MESSAGE };
  } finally {
    bitmap?.close();
  }
}

function newCanvas(width: number, height: number, readsPixels = false) {
  const canvas = document.createElement("canvas");
  Object.assign(canvas, { width, height });
  const context = canvas.getContext("2d", { willReadFrequently: readsPixels });
  if (!context) throw new Error("sin lienzo");
  context.imageSmoothingQuality = "high";
  return { canvas, context };
}

async function toFile(canvas: HTMLCanvasElement, name: string, type: string, quality?: number): Promise<File> {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
  if (!blob || blob.size > LOGO_MAX_BYTES) throw new Error("no cabe");
  return new File([blob], name, { type });
}

export type Box = { x: number; y: number; width: number; height: number };

/** Zona con dibujo de una imagen RGBA: sin los bordes transparentes. Nula si todo es transparente. */
export function visibleBox(data: Uint8ClampedArray, width: number, height: number): Box | null {
  let [left, top, right, bottom] = [width, height, -1, -1];
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (data[(y * width + x) * 4 + 3] < 16) continue;
    if (x < left) left = x;
    if (x > right) right = x;
    if (y < top) top = y;
    bottom = y;
  }
  return right < 0 ? null : { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
}

/** Lo que conviene avisar de un logotipo ancho. `ink`: su color promedio, para saber si se pierde sobre el fondo de la tarjeta. */
export type WideLogoFacts = { boxed: boolean; narrow: boolean; ink: string };

export function wideLogoFacts(data: Uint8ClampedArray, width: number, box: Box): WideLogoFacts {
  const alpha = (x: number, y: number) => data[(y * width + x) * 4 + 3];
  const [right, bottom] = [box.x + box.width - 1, box.y + box.height - 1];
  const sum = [0, 0, 0];
  let weight = 0;
  for (let y = box.y; y <= bottom; y++) for (let x = box.x; x <= right; x++) {
    const i = (y * width + x) * 4;
    weight += data[i + 3];
    for (let c = 0; c < 3; c++) sum[c] += data[i + c] * data[i + 3];
  }
  return {
    boxed: [alpha(box.x, box.y), alpha(right, box.y), alpha(box.x, bottom), alpha(right, bottom)].every((a) => a > 250),
    narrow: box.width / box.height < 2,
    ink: `#${sum.map((c) => Math.round(c / Math.max(1, weight)).toString(16).padStart(2, "0")).join("")}`,
  };
}

/** Avisos honestos: no impiden guardar, dicen cómo se va a ver y qué hacer. */
export function wideLogoAdvice(facts: WideLogoFacts, background: string): string[] {
  return [
    facts.narrow ? "Este logotipo es casi cuadrado, así que aquí se verá pequeño. Te conviene subirlo como «Logotipo cuadrado»." : null,
    facts.boxed ? "Tiene fondo propio: se verá como un recuadro sobre la tarjeta. Si tienes el archivo PNG sin fondo, usa ese." : null,
    !facts.boxed && contrastRatio(facts.ink, background) < 2 ? "Casi no se distingue sobre el fondo de tu tarjeta. Usa una versión más clara u oscura, o cambia el fondo." : null,
  ].filter((v) => v !== null);
}

export type PreparedWideLogo = { ok: true; file: File; facts: WideLogoFacts } | { ok: false; message: string };

/** Quita los bordes vacíos y acomoda el logotipo completo en 16:5, sobre transparente. */
export function prepareWideLogo(file: File): Promise<PreparedWideLogo> {
  return withBitmap(file, async (bitmap) => {
    const scale = Math.min(1, (WIDE_LOGO.width * 2) / Math.max(bitmap.width, bitmap.height));
    const [width, height] = [Math.max(1, Math.round(bitmap.width * scale)), Math.max(1, Math.round(bitmap.height * scale))];
    const source = newCanvas(width, height, true);
    source.context.drawImage(bitmap, 0, 0, width, height);
    const { data } = source.context.getImageData(0, 0, width, height);
    const box = visibleBox(data, width, height);
    if (!box) throw new Error("vacía");
    const fit = Math.min(WIDE_LOGO.width / box.width, WIDE_LOGO.height / box.height);
    const [w, h] = [box.width * fit, box.height * fit];
    const target = newCanvas(WIDE_LOGO.width, WIDE_LOGO.height);
    // A la izquierda, que es donde empieza en la tarjeta: centrado parecería mal alineado.
    target.context.drawImage(source.canvas, box.x, box.y, box.width, box.height, 0, (WIDE_LOGO.height - h) / 2, w, h);
    return { ok: true as const, file: await toFile(target.canvas, "logotipo-ancho.png", "image/png"), facts: wideLogoFacts(data, width, box) };
  });
}

/** Foto ya reducida, lista para probar recortes sin volver a decodificarla. */
export type CoverSource = { canvas: HTMLCanvasElement; small: boolean };
export type PreparedCover = { ok: true; source: CoverSource } | { ok: false; message: string };

/** Recorte de 1032:812 más grande que cabe. `position`: 0 = arriba o izquierda, 1 = abajo o derecha. `axis` nulo: no sobra nada. */
export function coverCrop(width: number, height: number, position: number): Box & { axis: "x" | "y" | null } {
  const ratio = COVER.width / COVER.height;
  const box = width / height > ratio ? { width: height * ratio, height } : { width, height: width / ratio };
  const spare = { x: width - box.width, y: height - box.height };
  const axis = Math.max(spare.x, spare.y) < 2 ? null : spare.x > spare.y ? "x" : "y";
  return { ...box, x: spare.x * position, y: spare.y * position, axis };
}

export function prepareCover(file: File): Promise<PreparedCover> {
  return withBitmap(file, async (bitmap) => {
    const scale = Math.min(1, Math.max(COVER.width / bitmap.width, COVER.height / bitmap.height));
    const { canvas, context } = newCanvas(Math.max(1, Math.round(bitmap.width * scale)), Math.max(1, Math.round(bitmap.height * scale)));
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return { ok: true as const, source: { canvas, small: bitmap.width < 640 || bitmap.height < 500 } };
  });
}

/** Viaja en JPEG porque pesa menos; el servidor la rehace en PNG. Lanza si el navegador no puede. */
export async function cropCover(source: CoverSource, position: number): Promise<File> {
  const { x, y, width, height } = coverCrop(source.canvas.width, source.canvas.height, position);
  const { canvas, context } = newCanvas(COVER.width, COVER.height);
  context.drawImage(source.canvas, x, y, width, height, 0, 0, COVER.width, COVER.height);
  return toFile(canvas, "portada.jpg", "image/jpeg", 0.9);
}
