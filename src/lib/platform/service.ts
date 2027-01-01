import "server-only";
import { readBillingSetup } from "@/domain/billing/config";
import { billingFacts, type ServiceFacts } from "@/domain/platform/service";
import { readWalletSetup } from "@/domain/wallet/config";
import { serverEnv } from "@/lib/env";

/** Qué está configurado, en sí o no. Ningún valor sale de esta función. */
export function readServiceFacts(): ServiceFacts {
  const env = serverEnv();
  const wallet = readWalletSetup(process.env);
  return {
    billing: billingFacts(readBillingSetup(process.env)),
    // El mismo mínimo que exige la ruta de conciliación.
    reconcileTask: (process.env.BILLING_CRON_SECRET?.trim().length ?? 0) >= 32,
    captchaSiteKey: Boolean(process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim()),
    captchaRequired: env.REQUIRE_CAPTCHA,
    googleWallet: wallet.status === "ready" ? wallet.config.mode : wallet.status === "off" ? "off" : "incomplete",
    walletTask: (process.env.WALLET_CRON_SECRET?.trim().length ?? 0) >= 32,
    serverKey: Boolean(env.SUPABASE_SECRET_KEY),
  };
}
