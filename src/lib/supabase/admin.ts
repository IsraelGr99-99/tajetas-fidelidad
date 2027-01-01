import "server-only";
import { createClient } from "@supabase/supabase-js";
import { serverEnv } from "@/lib/env";

/**
 * Cliente con la llave secreta: OMITE RLS. Uso restringido a operaciones de Auth
 * que la base no puede hacer (p. ej. borrar el usuario de Supabase Auth al eliminar
 * la cuenta, o quitar el segundo paso de quien perdió su teléfono, solo a través de
 * `src/lib/platform/mfa-reset.ts` y con una autorización de la base: ADR-045), a los objetos de imagen en Storage, solo a través de
 * `src/lib/images/storage.ts` (ADR-037), y a las RPC `billing_*` del cobro, solo a través de
 * `src/lib/billing/db.ts` (ADR-044), y a las RPC `wallet_*`, solo a través de `src/lib/wallet/db.ts` (ADR-048),
 * y a las RPC `trial_notice*`, solo a través de `src/lib/notices/db.ts` (ADR-050). Nunca usarlo para leer o escribir datos de negocio.
 */
export function createSupabaseAdminClient() {
  const env = serverEnv();
  if (!env.NEXT_PUBLIC_SUPABASE_URL || !env.SUPABASE_SECRET_KEY) return null;
  return createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SECRET_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
