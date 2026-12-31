import "server-only";
import { cache } from "react";
import { z } from "zod";
import { staffContextSchema } from "@/domain/staff/permissions";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const statusSchema = z.object({ ok: z.literal(true), open: z.boolean() });

/**
 * ¿Está abierto el registro de negocios? Lo decide el interruptor de la base (ADR-043).
 * Todo lo que no sea un «sí» explícito cuenta como no: la portada no debe ofrecer algo que falla,
 * ni esperar a una base lenta.
 */
export const getSignupStatus = cache(async (): Promise<"open" | "closed" | "unavailable" | "not_configured"> => {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return "not_configured";
  try {
    const { data, error } = await supabase.rpc("get_signup_status").abortSignal(AbortSignal.timeout(2500));
    // PGRST202: la app se publicó antes que la migración. Sin registro, está cerrado.
    if (error) return error.code === "PGRST202" ? "closed" : "unavailable";
    const parsed = statusSchema.safeParse(data);
    return parsed.success ? (parsed.data.open ? "open" : "closed") : "unavailable";
  } catch {
    return "unavailable";
  }
});

export type SignupStep =
  | { step: "email" }
  | { step: "second_factor"; enrolled: boolean }
  /** Ya tuvo su prueba: no puede registrar otro negocio. El nombre solo si sigue siendo su negocio. */
  | { step: "trial_used"; businessName: string | null }
  | { step: "business"; email: string; invited: boolean; otherBusinesses: string[] };

/** En qué paso va la persona. Solo decide qué se muestra: `signup_create_business` lo comprueba todo otra vez. */
export async function getSignupStep(): Promise<SignupStep> {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { step: "email" };
  const { data: claimsData } = await supabase.auth.getClaims();
  if (!claimsData?.claims?.sub) return { step: "email" };
  // `getUser` y no solo el JWT: los factores vigentes los conoce Supabase Auth.
  const { data } = await supabase.auth.getUser();
  const user = data.user;
  if (!user?.email || !user.email_confirmed_at) return { step: "email" };
  // Antes del segundo paso y del formulario. La respuesta solo habla de esta cuenta y no dice con qué negocio.
  const eligibility = await supabase.rpc("get_my_signup_eligibility");
  // PGRST202: la app se publicó antes que la migración. El alta lo comprueba igual.
  if (eligibility.error && eligibility.error.code !== "PGRST202") throw new Error(`get_my_signup_eligibility falló (${eligibility.error.code ?? "sin código"})`);
  const trialUsed = eligibility.data?.trial_used === true;
  const enrolled = (user.factors ?? []).some((factor) => factor.status === "verified");
  if (!trialUsed && (!enrolled || claimsData.claims.aal !== "aal2")) return { step: "second_factor", enrolled };

  const context = await supabase.rpc("get_staff_context");
  if (context.error) throw new Error(`get_staff_context falló (${context.error.code ?? "sin código"})`);
  const parsed = staffContextSchema.parse(context.data);
  const memberships = parsed.ok ? parsed.memberships : [];
  if (trialUsed) return { step: "trial_used", businessName: memberships.find((m) => m.role === "owner")?.business_name ?? null };
  return { step: "business", email: user.email, invited: parsed.ok && parsed.pending_invitations, otherBusinesses: memberships.map((m) => m.business_name) };
}
