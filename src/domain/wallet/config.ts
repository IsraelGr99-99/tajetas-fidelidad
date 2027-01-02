import { createHash } from "node:crypto";
import { isStrictProduction } from "@/lib/security/deployment";

/**
 * Configuración de Google Wallet (ADR-048). Reglas puras, como las del cobro: las usan el arranque
 * (`src/instrumentation.ts`), el servidor y las pruebas. Nunca devuelve ni imprime el valor de una llave.
 */
type Env = Record<string, string | undefined>;

export type WalletConfig = {
  issuerId: string;
  clientEmail: string;
  privateKey: string;
  mode: "demo" | "public";
  appUrl: string;
  supabaseUrl: string | null;
  /** Logotipo por omisión de la plataforma, si el negocio no subió el suyo. */
  logoUrl: string | null;
  tokenUrl: string;
  apiUrl: string;
  saveUrl: string;
  /** Solo pruebas: servidor local que imita a Google. */
  simulated: boolean;
  /** En producción y en modo de prueba, los únicos negocios que lo ofrecen. Null = todos. */
  onlyBusinesses: ReadonlySet<string> | null;
};
export type WalletSetup = { status: "ready"; config: WalletConfig } | { status: "off" } | { status: "incomplete"; problem: string } | { status: "invalid"; problem: string };

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
export const envText = (env: Env, name: string) => env[name]?.trim() ?? "";
export const isLocalUrl = (url: string) => URL.canParse(url) && LOOPBACK.has(new URL(url).hostname);
export const trimSlash = (url: string) => url.replace(/\/+$/, "");

export function readWalletSetup(env: Env): WalletSetup {
  const invalid = (problem: string): WalletSetup => ({ status: "invalid", problem });
  const incomplete = (problem: string): WalletSetup => ({ status: "incomplete", problem });
  const strict = isStrictProduction(env);
  const appUrl = trimSlash(envText(env, "NEXT_PUBLIC_APP_URL") || "http://localhost:3000");
  const simulator = trimSlash(envText(env, "GOOGLE_WALLET_SIMULATOR_URL"));

  // El simulador se rechaza antes que nada: en producción su sola presencia impide arrancar.
  if (simulator) {
    if (strict) return invalid("GOOGLE_WALLET_SIMULATOR_URL no puede existir en producción: es solo para pruebas locales.");
    if (!isLocalUrl(simulator) || new URL(simulator).protocol !== "http:") return invalid("GOOGLE_WALLET_SIMULATOR_URL solo puede apuntar a este mismo equipo.");
    // CI o E2E definidas por error en el hosting apagan la comprobación de arriba; un sitio público la detiene igual.
    if (!isLocalUrl(appUrl)) return invalid("GOOGLE_WALLET_SIMULATOR_URL solo se acepta si NEXT_PUBLIC_APP_URL también es de este equipo.");
  }

  const issuerId = envText(env, "GOOGLE_WALLET_ISSUER_ID");
  const encoded = envText(env, "GOOGLE_WALLET_SERVICE_ACCOUNT_JSON_BASE64");
  if (!issuerId && !encoded) return { status: "off" };
  if (!issuerId || !encoded) return incomplete("Falta el número de emisor o la llave de la cuenta de servicio.");
  if (!/^\d{5,30}$/.test(issuerId)) return incomplete("GOOGLE_WALLET_ISSUER_ID debe ser solo números.");
  const mode = envText(env, "GOOGLE_WALLET_MODE") || "demo";
  if (mode !== "demo" && mode !== "public") return incomplete("GOOGLE_WALLET_MODE debe ser demo o public.");

  let account: { client_email?: unknown; private_key?: unknown };
  try {
    account = JSON.parse(Buffer.from(encoded, "base64").toString("utf8")) ?? {};
  } catch {
    return incomplete("GOOGLE_WALLET_SERVICE_ACCOUNT_JSON_BASE64 no es el archivo de la cuenta de servicio en base64.");
  }
  if (typeof account.client_email !== "string" || !account.client_email.includes("@") || typeof account.private_key !== "string" || !account.private_key.includes("PRIVATE KEY"))
    return incomplete("GOOGLE_WALLET_SERVICE_ACCOUNT_JSON_BASE64 no contiene una cuenta de servicio.");

  const logo = envText(env, "GOOGLE_WALLET_LOGO_URL");
  const supabase = trimSlash(envText(env, "NEXT_PUBLIC_SUPABASE_URL"));
  return {
    status: "ready",
    config: {
      issuerId, clientEmail: account.client_email, privateKey: account.private_key, mode, appUrl,
      supabaseUrl: supabase || null, logoUrl: URL.canParse(logo) ? logo : null, simulated: Boolean(simulator),
      // Fijas a propósito: no se toman del archivo de la cuenta, para que nada desvíe la firma a otro sitio.
      tokenUrl: simulator ? `${simulator}/token` : "https://oauth2.googleapis.com/token",
      apiUrl: `${simulator || "https://walletobjects.googleapis.com"}/walletobjects/v1`,
      saveUrl: `${simulator || "https://pay.google.com"}/gp/v/save/`,
      // En modo de prueba Google solo deja guardar a cuentas anotadas: al público no se le ofrece algo que le va a fallar.
      onlyBusinesses: strict && mode === "demo" ? new Set(envText(env, "GOOGLE_WALLET_TEST_BUSINESSES").split(",").map((s) => s.trim()).filter(Boolean)) : null,
    },
  };
}

/** Problema que impide arrancar, o null. Una configuración incompleta solo apaga Wallet: nunca detiene los sellos. */
export function walletConfigError(env: Env): string | null {
  const setup = readWalletSetup(env);
  if (setup.status === "invalid") return `${setup.problem} (docs/google-wallet.md)`;
  const cron = envText(env, "WALLET_CRON_SECRET");
  if (cron && cron.length < 32) return "WALLET_CRON_SECRET debe tener al menos 32 caracteres (docs/google-wallet.md)";
  if (cron && cron === envText(env, "BILLING_CRON_SECRET")) return "WALLET_CRON_SECRET debe ser distinto de BILLING_CRON_SECRET (docs/google-wallet.md)";
  return null;
}

export const walletAppliesTo = (config: WalletConfig, slug: string) => config.onlyBusinesses === null || config.onlyBusinesses.has(slug);

/** Súbelo si cambia lo que se dibuja en la clase: obliga a reenviar todas. */
const RENDER_VERSION = 1;
export const renderKey = (config: WalletConfig) =>
  createHash("sha256").update(JSON.stringify([RENDER_VERSION, config.appUrl, config.supabaseUrl, config.logoUrl])).digest("hex").slice(0, 16);
