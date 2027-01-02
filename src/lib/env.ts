import "server-only";
import { z } from "zod";
import { requireCaptchaSchema, trustedIpHeaderSchema } from "@/lib/security/deployment";

/**
 * Variables de entorno del servidor. Se validan una sola vez y de forma perezosa
 * para que las páginas públicas funcionen aunque las integraciones no estén configuradas.
 * Nunca importar este módulo desde componentes de cliente (lo impide `server-only`).
 */
const optional = z
  .string()
  .trim()
  .transform((v) => (v === "" ? undefined : v))
  .optional();

const serverEnvSchema = z.object({
  NEXT_PUBLIC_APP_URL: z.url().default("http://localhost:3000"),
  NEXT_PUBLIC_BUSINESS_URL: z.url().default("https://iautomexa.com"),
  NEXT_PUBLIC_SUPABASE_URL: optional,
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: optional,
  SUPABASE_SECRET_KEY: optional,
  // Google y Apple Wallet se validan aparte (src/domain/wallet): un dato mal escrito solo apaga Wallet.
  GOOGLE_WALLET_ISSUER_ID: optional,
  GOOGLE_WALLET_SERVICE_ACCOUNT_JSON_BASE64: optional,
  /** Cabecera con la IP real que reescribe el hosting (H-19). Obligatoria en producción estricta. */
  TRUSTED_IP_HEADER: z.literal("").transform(() => undefined).or(trustedIpHeaderSchema).optional(),
  /** `true` en producción: el servidor no arranca sin Site Key de Turnstile (H-20). */
  REQUIRE_CAPTCHA: requireCaptchaSchema,
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;

let cached: ServerEnv | undefined;

export function serverEnv(): ServerEnv {
  cached ??= serverEnvSchema.parse(process.env);
  return cached;
}
