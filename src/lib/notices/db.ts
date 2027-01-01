import "server-only";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export type NoticeRow = { ok: boolean; code?: string } & Record<string, unknown>;
/** Las RPC `trial_notice*`: solo las ejecuta el servidor. Un fallo de conexión se lanza; un rechazo se devuelve. */
export type NoticesDb = (fn: "trial_notices_due" | "trial_notice_begin" | "trial_notice_finish", args: Record<string, unknown>) => Promise<NoticeRow>;

export function createNoticesDb(): NoticesDb | null {
  const admin = createSupabaseAdminClient();
  if (!admin) return null;
  return async (fn, args) => {
    const { data, error } = await admin.rpc(fn, args).abortSignal(AbortSignal.timeout(8000));
    if (error || !data) throw new Error("db_unavailable");
    return data as NoticeRow;
  };
}
