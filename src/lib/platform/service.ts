import "server-only";
import { readBillingSetup } from "@/domain/billing/config";
import { billingFacts, type ServiceFacts } from "@/domain/platform/service";
import { integrationStatus, serverEnv } from "@/lib/env";

/** Qué está configurado, en sí o no. Ningún valor sale de esta función. */
export function readServiceFacts(): ServiceFacts {
  const env = serverEnv();
  const { googleWallet, googleWalletMode } = integrationStatus(env);
  return {
    billing: billingFacts(readBillingSetup(process.env)),
    // El mismo mínimo que exige la ruta de conciliación.
    reconcileTask: (process.env.BILLING_CRON_SECRET?.trim().length ?? 0) >= 32,
    captchaSiteKey: Boolean(process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim()),
    captchaRequired: env.REQUIRE_CAPTCHA,
    googleWallet, googleWalletMode,
    serverKey: Boolean(env.SUPABASE_SECRET_KEY),
  };
}
