import { isStrictProduction } from "@/lib/security/deployment";

/**
 * Configuración del cobro (ADR-044). Reglas puras: las usan el arranque (`src/instrumentation.ts`),
 * el servidor (`src/lib/billing/stripe.ts`) y las pruebas. Nunca devuelve ni imprime el valor de una llave.
 */
type Env = Record<string, string | undefined>;

/** La misma versión que fija el paquete `stripe` instalado; el destino de webhooks debe usarla también. */
export const STRIPE_API_VERSION = "2026-12-16.endive";

export type BillingMode = "test" | "live";
export type BillingConfig = {
  mode: BillingMode;
  secretKey: string;
  webhookSecret: string;
  /** Precio para contrataciones nuevas. */
  priceId: string;
  /** El anterior más los precios viejos que siguen cobrándose. */
  acceptedPrices: ReadonlySet<string>;
  /** Solo pruebas: servidor local que imita a Stripe. */
  simulator: URL | null;
  /** En producción con llaves de prueba, los únicos negocios que pueden usar el cobro. Null = todos. */
  onlyBusinesses: ReadonlySet<string> | null;
};
export type BillingSetup =
  | { status: "ready"; config: BillingConfig }
  | { status: "off"; reason: "missing" | "live_not_authorized" }
  | { status: "invalid"; problem: string };

const text = (env: Env, name: string) => env[name]?.trim() ?? "";
const list = (value: string) => value.split(",").map((v) => v.trim()).filter(Boolean);
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function readBillingSetup(env: Env): BillingSetup {
  const invalid = (problem: string): BillingSetup => ({ status: "invalid", problem });
  const strict = isStrictProduction(env);
  const mode = text(env, "STRIPE_MODE");
  const secretKey = text(env, "STRIPE_SECRET_KEY");
  const webhookSecret = text(env, "STRIPE_WEBHOOK_SECRET");
  const priceId = text(env, "STRIPE_PRICE_ID");
  const authorized = text(env, "STRIPE_LIVE_AUTHORIZED");
  const simulatorUrl = text(env, "STRIPE_SIMULATOR_URL");

  // El simulador se rechaza antes que nada: en producción su sola presencia impide arrancar.
  let simulator: URL | null = null;
  if (simulatorUrl) {
    if (strict) return invalid("STRIPE_SIMULATOR_URL no puede existir en producción: es solo para pruebas locales.");
    if (!URL.canParse(simulatorUrl)) return invalid("STRIPE_SIMULATOR_URL no es una dirección válida.");
    simulator = new URL(simulatorUrl);
    if (simulator.protocol !== "http:" || !LOOPBACK.has(simulator.hostname)) return invalid("STRIPE_SIMULATOR_URL solo puede apuntar a este mismo equipo.");
    // CI o E2E definidas por error en el hosting apagan la comprobación de arriba; un sitio público la detiene igual.
    const app = text(env, "NEXT_PUBLIC_APP_URL");
    if (app && !(URL.canParse(app) && LOOPBACK.has(new URL(app).hostname))) return invalid("STRIPE_SIMULATOR_URL solo se acepta si NEXT_PUBLIC_APP_URL también es de este equipo.");
  }
  if (!["", "test", "live"].includes(mode)) return invalid("STRIPE_MODE debe ser test o live.");
  if (!["", "true", "false"].includes(authorized)) return invalid("STRIPE_LIVE_AUTHORIZED debe ser true o false.");

  const keyMode = secretKey ? /^(?:sk|rk)_(test|live)_\S+$/.exec(secretKey)?.[1] : undefined;
  if (secretKey && !keyMode) return invalid("STRIPE_SECRET_KEY no parece una llave secreta o restringida de Stripe.");
  if (keyMode && mode && keyMode !== mode) return invalid(`Llaves mezcladas: STRIPE_MODE=${mode} pero STRIPE_SECRET_KEY es de modo ${keyMode}.`);
  if (webhookSecret && !/^whsec_\S+$/.test(webhookSecret)) return invalid("STRIPE_WEBHOOK_SECRET no parece un secreto de firma de Stripe.");
  if (priceId && !/^price_\w+$/.test(priceId)) return invalid("STRIPE_PRICE_ID debe ser el identificador de un precio (price_…), no el de un producto ni un importe.");
  const older = list(text(env, "STRIPE_ACCEPTED_PRICE_IDS"));
  if (older.some((id) => !/^price_\w+$/.test(id))) return invalid("STRIPE_ACCEPTED_PRICE_IDS debe ser una lista de precios (price_…) separados por comas.");
  if (simulator && (mode === "live" || keyMode === "live")) return invalid("El simulador nunca se usa con llaves reales.");

  if (!mode || !secretKey || !webhookSecret || !priceId) return { status: "off", reason: "missing" };
  if (mode === "live" && authorized !== "true") return { status: "off", reason: "live_not_authorized" };
  return {
    status: "ready",
    config: {
      mode: mode as BillingMode, secretKey, webhookSecret, priceId, acceptedPrices: new Set([priceId, ...older]), simulator,
      // Con llaves de prueba cualquiera "paga" con una tarjeta de prueba: en producción solo los negocios anotados.
      onlyBusinesses: strict && mode === "test" ? new Set(list(text(env, "STRIPE_TEST_BUSINESSES"))) : null,
    },
  };
}

/** Problema que impide arrancar, o null. Que falte configuración no es un problema: el cobro queda apagado. */
export function billingConfigError(env: Env): string | null {
  const setup = readBillingSetup(env);
  if (setup.status === "invalid") return `${setup.problem} (docs/cobros.md)`;
  const cron = text(env, "BILLING_CRON_SECRET");
  if (cron && cron.length < 32) return "BILLING_CRON_SECRET debe tener al menos 32 caracteres (docs/cobros.md)";
  return null;
}

export const billingAppliesTo = (config: BillingConfig, slug: string) => config.onlyBusinesses === null || config.onlyBusinesses.has(slug);
