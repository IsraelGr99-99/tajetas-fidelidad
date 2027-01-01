import type { BillingSetup } from "@/domain/billing/config";
import { isStrictProduction } from "@/lib/security/deployment";

/**
 * Configuración de los avisos por correo (ADR-050). Reglas puras, como las del cobro y Wallet: las usan el arranque
 * (`src/instrumentation.ts`), el servidor y las pruebas. Nunca devuelve ni imprime el valor de la llave en un problema.
 */
type Env = Record<string, string | undefined>;

export type NoticesConfig = {
  apiKey: string;
  from: string;
  replyTo: string | null;
  appUrl: string;
  apiUrl: string;
  /** Solo pruebas: servidor local que imita al proveedor. */
  simulated: boolean;
  /** Enlaces de los únicos negocios que reciben avisos mientras se prueba. Null = todos. */
  onlyBusinesses: readonly string[] | null;
};
export type NoticesSetup = { status: "ready"; config: NoticesConfig } | { status: "off" } | { status: "incomplete"; problem: string } | { status: "invalid"; problem: string };

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
const text = (env: Env, name: string) => env[name]?.trim() ?? "";
const isLocal = (url: string) => URL.canParse(url) && LOOPBACK.has(new URL(url).hostname);
const trimSlash = (url: string) => url.replace(/\/+$/, "");
const ADDRESS = "[^\\s<>@,;\"]+@[^\\s<>@,;\"]+\\.[^\\s<>@,;\"]+";
const SENDER = new RegExp(`^(?:${ADDRESS}|[^<>\\r\\n",;@]{1,60} <${ADDRESS}>)$`);

export function readNoticesSetup(env: Env): NoticesSetup {
  const invalid = (problem: string): NoticesSetup => ({ status: "invalid", problem });
  const incomplete = (problem: string): NoticesSetup => ({ status: "incomplete", problem });
  const appUrl = trimSlash(text(env, "NEXT_PUBLIC_APP_URL") || "http://localhost:3000");
  const simulator = trimSlash(text(env, "EMAIL_SIMULATOR_URL"));

  // Igual que en Wallet: el simulador se rechaza antes que nada, aunque falte el resto.
  if (simulator) {
    if (isStrictProduction(env)) return invalid("EMAIL_SIMULATOR_URL no puede existir en producción: es solo para pruebas locales.");
    if (!isLocal(simulator) || new URL(simulator).protocol !== "http:") return invalid("EMAIL_SIMULATOR_URL solo puede apuntar a este mismo equipo.");
    if (!isLocal(appUrl)) return invalid("EMAIL_SIMULATOR_URL solo se acepta si NEXT_PUBLIC_APP_URL también es de este equipo.");
  }

  const apiKey = text(env, "RESEND_API_KEY");
  const from = text(env, "EMAIL_FROM");
  const replyTo = text(env, "EMAIL_REPLY_TO");
  if (!apiKey && !from) return { status: "off" };
  if (!apiKey || !from) return incomplete("Falta RESEND_API_KEY o EMAIL_FROM.");
  if (/\s/.test(apiKey)) return incomplete("RESEND_API_KEY tiene espacios.");
  if (!SENDER.test(from)) return incomplete("EMAIL_FROM debe ser un correo, o un nombre y el correo entre < y >.");
  if (replyTo && !new RegExp(`^${ADDRESS}$`).test(replyTo)) return incomplete("EMAIL_REPLY_TO debe ser un correo.");
  // Un correo de verdad con un botón hacia «localhost» no le sirve a nadie.
  if (!simulator && (!URL.canParse(appUrl) || new URL(appUrl).protocol !== "https:" || isLocal(appUrl)))
    return incomplete("NEXT_PUBLIC_APP_URL debe ser la dirección pública, con https, para que el botón del correo funcione.");
  const only = text(env, "NOTICES_TEST_BUSINESSES").split(",").map((s) => s.trim()).filter(Boolean);
  return {
    status: "ready",
    config: { apiKey, from, replyTo: replyTo || null, appUrl, apiUrl: simulator || "https://api.resend.com", simulated: Boolean(simulator), onlyBusinesses: only.length ? only : null },
  };
}

/**
 * A qué negocios se les puede escribir hoy: null = a todos; lista vacía = a nadie. El botón del correo lleva a contratar,
 * así que nadie recibe un aviso si para su negocio el cobro dice «Aún no disponible».
 */
export function noticeAudience(config: NoticesConfig, billing: BillingSetup): readonly string[] | null {
  if (billing.status !== "ready") return [];
  const paying = billing.config.onlyBusinesses;
  if (!paying) return config.onlyBusinesses;
  return config.onlyBusinesses ? config.onlyBusinesses.filter((slug) => paying.has(slug)) : [...paying];
}

/** Problema que impide arrancar, o null. Una configuración incompleta solo apaga los avisos. */
export function noticesConfigError(env: Env): string | null {
  const setup = readNoticesSetup(env);
  if (setup.status === "invalid") return `${setup.problem} (docs/despliegue.md)`;
  const cron = text(env, "NOTICES_CRON_SECRET");
  if (cron && cron.length < 32) return "NOTICES_CRON_SECRET debe tener al menos 32 caracteres (docs/despliegue.md)";
  if (cron && [text(env, "BILLING_CRON_SECRET"), text(env, "WALLET_CRON_SECRET")].includes(cron)) return "NOTICES_CRON_SECRET debe ser distinto de los otros secretos de tareas (docs/despliegue.md)";
  return null;
}
