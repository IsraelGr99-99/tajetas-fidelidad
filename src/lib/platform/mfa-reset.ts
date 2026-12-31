import "server-only";
import { randomBytes } from "node:crypto";
import type { createSupabaseAdminClient } from "@/lib/supabase/admin";

type Admin = NonNullable<ReturnType<typeof createSupabaseAdminClient>>;
export type MfaResetResult = { ok: true; recorded: boolean } | { ok: false; step: string };

/**
 * Ejecuta una recuperación que la base YA autorizó (`platform_authorize_mfa_reset`, ADR-045). La persona afectada la dice
 * la base al canjear la autorización, nunca el navegador. Cada paso se puede repetir con una autorización nueva.
 */
export async function runMfaReset(admin: Admin, resetId: string): Promise<MfaResetResult> {
  const begin = await admin.rpc("mfa_reset_begin", { p_reset_id: resetId });
  if (begin.error || !begin.data?.ok) return { ok: false, step: "authorization" };
  const { step, removed } = await reset(admin, begin.data.user_id as string).catch(() => ({ step: "unknown", removed: 0 }));
  const finish = await admin.rpc("mfa_reset_finish", { p_reset_id: resetId, p_failed_step: step, p_devices: removed });
  if (step) return { ok: false, step };
  return { ok: true, recorded: !finish.error && finish.data?.ok === true };
}

async function reset(admin: Admin, userId: string): Promise<{ step: string | null; removed: number }> {
  // Primero las sesiones: si se quitaran antes los dispositivos, una sesión robada podría inscribir el suyo.
  // La API no cierra sesiones por usuario; cambiar la contraseña sí las cierra todas, y anula la anterior si la robaron.
  const { error: sessionError } = await admin.auth.admin.updateUserById(userId, { password: `Aa1-${randomBytes(32).toString("base64url")}` });
  if (sessionError) return { step: "close_sessions", removed: 0 };
  const { data, error: listError } = await admin.auth.admin.mfa.listFactors({ userId });
  if (listError) return { step: "list_devices", removed: 0 };
  let removed = 0;
  for (const { id } of data.factors) {
    const { error } = await admin.auth.admin.mfa.deleteFactor({ id, userId });
    if (error && error.code !== "mfa_factor_not_found") return { step: "remove_devices", removed };
    if (!error) removed += 1;
  }
  return { step: null, removed };
}
