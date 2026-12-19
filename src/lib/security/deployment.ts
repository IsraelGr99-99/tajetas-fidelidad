import { z } from "zod";

/**
 * Reglas puras de despliegue (sin `server-only` para probarlas con Vitest).
 * Las usan `src/lib/env.ts`, `src/actions/staff-login.ts` y `src/instrumentation.ts`.
 * Ver ADR-033 y docs/despliegue.md.
 */

type Env = Record<string, string | undefined>;

/** Nombre de cabecera HTTP: minúsculas, dígitos y guiones (p. ej. `x-vercel-forwarded-for`). */
export const trustedIpHeaderSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9-]{0,62}$/, "TRUSTED_IP_HEADER debe ser un nombre de cabecera (letras, dígitos y guiones).");

/** `REQUIRE_CAPTCHA`: solo `true`, `false` o vacía. Un valor mal escrito no se toma como `false` en silencio. */
export const requireCaptchaSchema = z
  .enum(["true", "false", ""], { message: "REQUIRE_CAPTCHA debe ser true o false." })
  .optional()
  .transform((v) => v === "true");

/** Valor por defecto fuera de producción estricta (Vercel). */
export const DEFAULT_TRUSTED_IP_HEADER = "x-vercel-forwarded-for";

function flag(value: string | undefined) {
  return Boolean(value) && value !== "0" && value !== "false";
}

/**
 * Producción estricta: build de producción que no corre en CI ni en las pruebas e2e.
 * Playwright arranca el servidor con `E2E=true` (playwright.config.ts) y los servicios
 * de CI definen `CI`. Nunca definas ninguna de las dos en el hosting.
 */
export function isStrictProduction(env: Env): boolean {
  return env.NODE_ENV === "production" && !flag(env.CI) && !flag(env.E2E);
}

export type ClientIp = { ok: true; ip: string } | { ok: false; reason: "header_not_configured" | "header_invalid" | "ip_missing" };

/** Una IPv4/IPv6 razonable; cualquier otra cosa se trata como si no hubiera llegado. */
const IP_PATTERN = /^[0-9a-f:.]{2,45}$/i;

/**
 * IP del cliente para el límite por dispositivo del acceso del personal (H-19).
 * Solo se confía en la cabecera que el hosting reescribe (`TRUSTED_IP_HEADER`).
 * En producción estricta falla cerrado: sin cabecera configurada o sin IP no hay
 * solicitud, en lugar de meter a todos en el mismo cubo `desconocido`.
 */
export function resolveClientIp(env: Env, getHeader: (name: string) => string | null | undefined): ClientIp {
  const strict = isStrictProduction(env);
  const raw = env.TRUSTED_IP_HEADER?.trim();
  if (!raw && strict) return { ok: false, reason: "header_not_configured" };
  const header = trustedIpHeaderSchema.safeParse(raw || DEFAULT_TRUSTED_IP_HEADER);
  if (!header.success) return { ok: false, reason: "header_invalid" };

  const ip = getHeader(header.data)?.split(",")[0]?.trim();
  if (ip && IP_PATTERN.test(ip)) return { ok: true, ip: ip.toLowerCase() };
  if (strict) return { ok: false, reason: "ip_missing" };
  // Desarrollo y e2e: sin proxy delante no llega la cabecera.
  return { ok: true, ip: "desconocido" };
}

/**
 * H-20: con `REQUIRE_CAPTCHA=true`, el servidor no arranca (ni compila) si el build
 * no trae la Site Key de Turnstile. Devuelve el problema o `null`.
 */
export function captchaConfigError(env: Env): string | null {
  const required = requireCaptchaSchema.safeParse(env.REQUIRE_CAPTCHA?.trim());
  if (!required.success) return required.error.issues[0]?.message ?? "REQUIRE_CAPTCHA no es válida.";
  if (required.data && !env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim()) {
    return "REQUIRE_CAPTCHA=true pero el build no tiene NEXT_PUBLIC_TURNSTILE_SITE_KEY: el acceso quedaría sin CAPTCHA. Define la Site Key y vuelve a compilar (docs/despliegue.md).";
  }
  return null;
}
