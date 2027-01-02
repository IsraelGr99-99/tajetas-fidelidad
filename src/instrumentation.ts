import { billingConfigError } from "@/domain/billing/config";
import { noticesConfigError, readNoticesSetup } from "@/domain/notices/config";
import { appleWalletConfigError, readAppleWalletSetup } from "@/domain/wallet/apple-config";
import { readWalletSetup, walletConfigError } from "@/domain/wallet/config";
import { captchaConfigError } from "@/lib/security/deployment";

/**
 * Se ejecuta una vez al arrancar el servidor (Next.js `instrumentation`), antes de
 * atender peticiones. H-20: con `REQUIRE_CAPTCHA=true` el servidor no arranca si el
 * build no incluyó la Site Key de Turnstile, para que el acceso nunca quede sin
 * CAPTCHA en silencio. `NEXT_PUBLIC_TURNSTILE_SITE_KEY` se lee tal como quedó
 * incrustada en el build; `REQUIRE_CAPTCHA` se lee en tiempo de ejecución.
 */
export function register() {
  const problem = captchaConfigError({
    REQUIRE_CAPTCHA: process.env.REQUIRE_CAPTCHA,
    NEXT_PUBLIC_TURNSTILE_SITE_KEY: process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY,
  });
  if (problem) throw new Error(problem);
  // ADR-044: llaves de prueba y reales mezcladas, o el simulador en producción, impiden arrancar.
  const billing = billingConfigError(process.env);
  if (billing) throw new Error(billing);
  // ADR-048: el simulador de Google Wallet en producción impide arrancar; una configuración incompleta solo apaga Wallet.
  const wallet = walletConfigError(process.env);
  if (wallet) throw new Error(wallet);
  const setup = readWalletSetup(process.env);
  if (setup.status === "incomplete") console.warn(`Google Wallet apagado: ${setup.problem} (docs/google-wallet.md)`);
  // ADR-053: igual con Apple Wallet.
  const apple = appleWalletConfigError(process.env);
  if (apple) throw new Error(apple);
  const appleSetup = readAppleWalletSetup(process.env);
  if (appleSetup.status === "incomplete") console.warn(`Apple Wallet apagado: ${appleSetup.problem} (docs/apple-wallet.md)`);
  // ADR-050: lo mismo para los avisos por correo.
  const notices = noticesConfigError(process.env);
  if (notices) throw new Error(notices);
  const email = readNoticesSetup(process.env);
  if (email.status === "incomplete") console.warn(`Avisos por correo apagados: ${email.problem} (docs/despliegue.md)`);
}
