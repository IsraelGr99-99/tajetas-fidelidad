import "server-only";
import QRCode from "qrcode";
import { businessPublicUrl, isLocalUrl } from "@/domain/platform/business";
import { serverEnv } from "@/lib/env";

/**
 * QR del enlace público de un negocio, en negro sobre blanco y con margen: es lo que
 * mejor leen los teléfonos ya impreso. Solo contiene el enlace; no caduca.
 */
export async function businessQr(slug: string) {
  const url = businessPublicUrl(serverEnv().NEXT_PUBLIC_APP_URL, slug);
  const options = { errorCorrectionLevel: "Q", margin: 4, color: { dark: "#000000ff", light: "#ffffffff" } } as const;
  const [svg, png] = await Promise.all([
    QRCode.toString(url, { ...options, type: "svg" }),
    QRCode.toDataURL(url, { ...options, type: "image/png", width: 1200 }),
  ]);
  return { url, svg: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`, png, local: isLocalUrl(url) };
}
