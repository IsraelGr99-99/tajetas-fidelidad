import { billingConfigError } from "@/domain/billing/config";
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
}
