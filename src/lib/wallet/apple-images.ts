import "server-only";
import { createHash } from "node:crypto";
import type { ReactElement, ReactNode } from "react";
import { MARKS } from "@/components/loyalty/StampMark";
import type { CardColors, StampIcon } from "@/domain/loyalty/branding";

/**
 * Imágenes del pase de Apple (ADR-053), en los tamaños de sus lineamientos: icono 38×38 puntos, logotipo de hasta 160×50 y
 * franja de 375×144, a 2x y 3x. Salen de las imágenes que el negocio ya subió, rehechas por nosotros (ADR-037).
 */
export type PassImages = Record<string, Uint8Array>;
export type ImageSource = CardColors & { icon: StampIcon; logoUrl: string | null; wideLogoUrl: string | null; coverUrl: string | null; stamps: number; required: number };

const MAX_BYTES = 2 * 1024 * 1024;
const DOWNLOAD_MS = 8_000;
const STRIP = { width: 375, height: 144 };
const CLEAR = { r: 0, g: 0, b: 0, alpha: 0 };

/** Null si el archivo ya no existe: el pase sale sin esa imagen. Cualquier otra falla se lanza, para no dejar un pase incompleto. */
async function download(url: string): Promise<Buffer | null> {
  const res = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(DOWNLOAD_MS) });
  if (res.status === 400 || res.status === 404) return null;
  if (!res.ok || Number(res.headers.get("content-length")) > MAX_BYTES) throw new Error("image_unavailable");
  const bytes = Buffer.from(await res.arrayBuffer());
  if (bytes.length > MAX_BYTES) throw new Error("image_unavailable");
  return bytes;
}

/** El dibujo del sello vive en un componente; aquí se pasa a SVG sin React DOM. Solo recibe `MARKS`, que es nuestro. */
function toSvg(node: ReactNode): string {
  if (Array.isArray(node)) return node.map(toSvg).join("");
  if (!node || typeof node !== "object" || !("props" in node)) return "";
  const { type, props } = node as ReactElement<Record<string, unknown> & { children?: ReactNode }>;
  const attributes = Object.entries(props).filter(([k]) => k !== "children").map(([k, v]) => ` ${k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}="${String(v)}"`).join("");
  return `<${String(type)}${attributes}>${toSvg(props.children)}</${String(type)}>`;
}
const mark = (icon: StampIcon, color: string, x: number, y: number, size: number) =>
  `<svg x="${x}" y="${y}" width="${size}" height="${size}" viewBox="0 0 24 24" color="${color}">${toSvg(MARKS[icon])}</svg>`;

/** Un círculo por sello: lleno si ya se ganó. El conteo también va como texto en el pase. */
export function stampsSvg(s: Pick<ImageSource, "background" | "secondary" | "icon" | "stamps" | "required">): string {
  const layouts = [1, 2, 3, 4, 5].map((rows) => {
    const cols = Math.ceil(s.required / rows);
    return { rows, cols, cell: Math.min((STRIP.width - 24) / cols, (STRIP.height - 20) / rows, 72) };
  });
  const { rows, cols, cell } = layouts.reduce((best, l) => (l.cell > best.cell ? l : best));
  const r = cell * 0.42;
  const circles = Array.from({ length: s.required }, (_, i) => {
    const row = Math.floor(i / cols);
    const inRow = row === rows - 1 ? s.required - cols * row : cols;
    const cx = STRIP.width / 2 + (i % cols - (inRow - 1) / 2) * cell;
    const cy = STRIP.height / 2 + (row - (Math.ceil(s.required / cols) - 1) / 2) * cell;
    return i < s.stamps
      ? `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${s.secondary}"/>${mark(s.icon, s.background, cx - r * 0.6, cy - r * 0.6, r * 1.2)}`
      : `<circle cx="${cx}" cy="${cy}" r="${r - 1}" fill="none" stroke="${s.secondary}" stroke-width="1.5" stroke-dasharray="3 3"/>`;
  }).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${STRIP.width} ${STRIP.height}" width="${STRIP.width * 3}" height="${STRIP.height * 3}"><rect width="100%" height="100%" fill="${s.background}"/>${circles}</svg>`;
}
const iconSvg = (s: ImageSource) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 38 38" width="114" height="114"><rect width="38" height="38" fill="${s.background}"/>${mark(s.icon, s.secondary, 8, 8, 22)}</svg>`;

async function draw(s: ImageSource): Promise<PassImages> {
  const sharp = (await import("sharp")).default;
  const [logo, wide, cover] = await Promise.all([s.logoUrl, s.wideLogoUrl, s.coverUrl].map((url) => (url ? download(url) : null)));
  const images: PassImages = {};
  const icon = logo ? sharp(logo).flatten({ background: s.background }) : sharp(Buffer.from(iconSvg(s)));
  const strip = cover ? sharp(cover) : s.required > 0 ? sharp(Buffer.from(stampsSvg(s))) : null;
  for (const scale of [1, 2, 3]) {
    const at = scale === 1 ? "" : `@${scale}x`;
    images[`icon${at}.png`] = await icon.clone().resize(38 * scale, 38 * scale, { fit: "cover" }).png({ compressionLevel: 9 }).toBuffer();
    if (scale === 1) continue;
    if (wide) images[`logo${at}.png`] = await sharp(wide).resize(160 * scale, 50 * scale, { fit: "inside" }).png({ compressionLevel: 9 }).toBuffer();
    else if (logo) images[`logo${at}.png`] = await sharp(logo).resize(50 * scale, 50 * scale, { fit: "contain", background: CLEAR }).png({ compressionLevel: 9 }).toBuffer();
    if (strip) images[`strip${at}.png`] = await strip.clone().resize(STRIP.width * scale, STRIP.height * scale, { fit: "cover" }).png({ palette: true, effort: 7 }).toBuffer();
  }
  return images;
}

/** Las mismas imágenes sirven a muchos clientes: se guardan las últimas en memoria. Una falla no se guarda. */
const cache = new Map<string, Promise<PassImages>>();
const MAX_CACHED = 60;
export function passImages(s: ImageSource): Promise<PassImages> {
  // Con portada, los sellos no cambian ninguna imagen.
  const shown = s.coverUrl ? { ...s, stamps: 0, required: 0 } : { ...s, stamps: Math.min(s.stamps, s.required) };
  const key = createHash("sha256").update(JSON.stringify(shown)).digest("hex");
  const known = cache.get(key);
  if (known) {
    cache.delete(key);
    cache.set(key, known);
    return known;
  }
  const entry = draw(shown);
  cache.set(key, entry);
  entry.catch(() => cache.delete(key));
  if (cache.size > MAX_CACHED) cache.delete(cache.keys().next().value!);
  return entry;
}
