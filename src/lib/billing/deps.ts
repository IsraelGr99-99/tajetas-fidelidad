import "server-only";
import { createBillingDb } from "./db";
import { billingConfig, createStripe } from "./stripe";
import type { BillingDeps } from "./sync";

/** Todo lo necesario para hablar con Stripe, o null si el cobro está apagado. */
export function billingDeps(): BillingDeps | null {
  const config = billingConfig();
  const db = config ? createBillingDb() : null;
  return config && db ? { config, db, stripe: createStripe(config) } : null;
}
