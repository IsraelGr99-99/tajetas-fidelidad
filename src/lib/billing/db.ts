import "server-only";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export type BillingRow = { ok: boolean; code?: string } & Record<string, unknown>;
/** Las RPC `billing_*`: solo las ejecuta el servidor. Un fallo de conexión se lanza; un rechazo se devuelve. */
export type BillingDb = (fn: `billing_${string}`, args: Record<string, unknown>) => Promise<BillingRow>;

export function createBillingDb(): BillingDb | null {
  const admin = createSupabaseAdminClient();
  if (!admin) return null;
  return async (fn, args) => {
    const { data, error } = await admin.rpc(fn, args).abortSignal(AbortSignal.timeout(8000));
    if (error || !data) throw new Error("db_unavailable");
    return data as BillingRow;
  };
}
