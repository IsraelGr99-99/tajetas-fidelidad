import "server-only";
import { readBillingSetup } from "@/domain/billing/config";
import { readNoticesSetup } from "@/domain/notices/config";
import { billingFacts, type ServiceFacts } from "@/domain/platform/service";
import { readAppleWalletSetup } from "@/domain/wallet/apple-config";
import { readWalletSetup } from "@/domain/wallet/config";
import { serverEnv } from "@/lib/env";

/** Qué está configurado, en sí o no. Ningún valor sale de esta función. */
export function readServiceFacts(): ServiceFacts {
  const env = serverEnv();
  const notices = readNoticesSetup(process.env);
  const wallet = readWalletSetup(process.env);
  const apple = readAppleWalletSetup(process.env);
  return {
    billing: billingFacts(readBillingSetup(process.env)),
    // El mismo mínimo que exige la ruta de conciliación.
    reconcileTask: (process.env.BILLING_CRON_SECRET?.trim().length ?? 0) >= 32,
    captchaSiteKey: Boolean(process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim()),
    captchaRequired: env.REQUIRE_CAPTCHA,
    googleWallet: wallet.status === "ready" ? wallet.config.mode : wallet.status === "off" ? "off" : "incomplete",
    appleWallet: apple.status === "ready"
      ? { status: "ready", simulated: apple.config.simulated, limited: apple.config.onlyBusinesses !== null, validFrom: apple.config.validFrom, validTo: apple.config.validTo }
      : apple.status === "off" ? apple : { status: "incomplete", problem: apple.problem },
    walletTask: (process.env.WALLET_CRON_SECRET?.trim().length ?? 0) >= 32,
    trialEmails: notices.status === "ready" ? notices.config.simulated ? "simulated" : notices.config.onlyBusinesses ? "limited" : "ready" : notices.status === "off" ? "off" : "incomplete",
    noticesTask: (process.env.NOTICES_CRON_SECRET?.trim().length ?? 0) >= 32,
    serverKey: Boolean(env.SUPABASE_SECRET_KEY),
  };
}
