import "server-only";
import Stripe from "stripe";
import { type BillingConfig, STRIPE_API_VERSION, readBillingSetup } from "@/domain/billing/config";
import type { Plan } from "@/domain/billing/status";
import { CURRENCY } from "@/lib/format";

/** Cobro configurado, o null si está apagado. Una configuración inválida ya impidió arrancar; aquí se vuelve a rechazar. */
export function billingConfig(): BillingConfig | null {
  const setup = readBillingSetup(process.env);
  return setup.status === "ready" ? setup.config : null;
}

export function createStripe(config: Pick<BillingConfig, "secretKey" | "simulator">, options: { timeout?: number } = {}): Stripe {
  return new Stripe(config.secretKey, {
    apiVersion: STRIPE_API_VERSION,
    // El paquete reintenta con la misma llave de idempotencia. Los límites caben en lo que Stripe espera al webhook.
    maxNetworkRetries: 1,
    timeout: options.timeout ?? 8000,
    telemetry: false,
    ...(config.simulator ? { host: config.simulator.hostname, port: Number(config.simulator.port || 80), protocol: "http" as const } : {}),
  });
}

/** Código corto para bitácora y panel: nunca el mensaje de Stripe, que puede traer datos del cliente. */
export function stripeErrorCode(error: unknown): string {
  if (error instanceof Stripe.errors.StripeConnectionError) return "stripe_unreachable";
  if (error instanceof Stripe.errors.StripeAuthenticationError) return "stripe_auth";
  if (error instanceof Stripe.errors.StripePermissionError) return "stripe_permission";
  if (error instanceof Stripe.errors.StripeRateLimitError) return "stripe_rate_limited";
  if (error instanceof Stripe.errors.StripeInvalidRequestError) return "stripe_rejected";
  if (error instanceof Stripe.errors.StripeError) return "stripe_error";
  return error instanceof Error && /^[a-z_]{1,60}$/.test(error.message) ? error.message : "unknown";
}

/** Registro sin datos personales: solo códigos e identificadores de Stripe o del negocio. */
export function logBilling(step: string, details: Record<string, string | number | null>) {
  console.error(JSON.stringify({ area: "cobro", step, ...details }));
}

const PLAN_TTL = 5 * 60_000;
let cachedPlan: { id: string; until: number; plan: Plan } | undefined;

/**
 * El precio que se muestra es el del Price de Stripe. Null si no se puede vender: no es mensual en pesos, está
 * inactivo, es de otro modo o Stripe no responde. Los fallos no se guardan.
 */
export async function readPlan(stripe: Stripe, config: BillingConfig): Promise<Plan | null> {
  if (cachedPlan?.id === config.priceId && cachedPlan.until > Date.now()) return cachedPlan.plan;
  try {
    const price = await stripe.prices.retrieve(config.priceId);
    const problem = price.livemode !== (config.mode === "live") ? "price_other_mode"
      : !price.active ? "price_inactive"
      : price.type !== "recurring" || price.recurring?.interval !== "month" || price.recurring.interval_count !== 1 ? "price_not_monthly"
      : price.recurring.usage_type !== "licensed" || price.billing_scheme !== "per_unit" || !price.unit_amount ? "price_not_fixed"
      : price.currency.toUpperCase() !== CURRENCY ? "price_not_mxn" : null;
    if (problem) {
      logBilling("plan", { code: problem });
      return null;
    }
    const plan: Plan = { amountCents: price.unit_amount!, taxInclusive: price.tax_behavior === "inclusive" ? true : price.tax_behavior === "exclusive" ? false : null };
    cachedPlan = { id: config.priceId, until: Date.now() + PLAN_TTL, plan };
    return plan;
  } catch (error) {
    logBilling("plan", { code: stripeErrorCode(error) });
    return null;
  }
}
