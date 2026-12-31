"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import type { ActionState } from "@/actions/management";
import { PLATFORM_PRIVACY_VERSION, SIGNUP_PATH, TERMS_VERSION, signupErrorMessage, signupSchema } from "@/domain/business/onboarding";
import { emailSchema } from "@/domain/customer/contact";
import { clientHash } from "@/lib/security/client-hash";
import { rememberBusiness } from "@/lib/staff/session";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/**
 * Registro autoservicio (ADR-043). Aceptan POST directo: quién es la persona sale de su sesión
 * verificada, y si puede registrar un negocio lo decide `signup_create_business`.
 */
export type SignupCodeCheck = { ok: true } | { ok: false; message: string };

/**
 * Límite por correo y por dispositivo antes de pedir el código. Responde lo mismo tenga o no
 * cuenta el correo. Como en `checkStaffCodeAction`, el envío lo hace el navegador con su propio
 * token de CAPTCHA, que valida Supabase Auth.
 */
export async function requestSignupCodeAction(rawEmail: string): Promise<SignupCodeCheck> {
  const parsed = emailSchema.safeParse(String(rawEmail ?? ""));
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Correo inválido." };
  const admin = createSupabaseAdminClient();
  if (!admin) return { ok: false, message: "El registro no está disponible en este momento. Inténtalo más tarde." };
  const clientKey = await clientHash("signup-otp");
  if (!clientKey) return { ok: false, message: "No pudimos procesar la solicitud. Intenta de nuevo más tarde." };
  const { data, error } = await admin.rpc("request_signup_code", { p_email: parsed.data, p_client_hash: clientKey });
  if (error) return { ok: false, message: "No hubo respuesta. Revisa tu internet e inténtalo de nuevo." };
  return data?.ok ? { ok: true } : { ok: false, message: signupErrorMessage(data?.code) };
}

export async function createOwnBusinessAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = signupSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) fieldErrors[String(issue.path[0] ?? "form")] ??= issue.message;
    return { ok: false, message: "Revisa los campos marcados.", fieldErrors };
  }
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { ok: false, message: "El servicio no está disponible en este momento. Inténtalo más tarde." };
  const d = parsed.data;
  const { data, error } = await supabase.rpc("signup_create_business", {
    p_owner_name: d.ownerName, p_name: d.name, p_slug: d.slug, p_branch_name: d.branchName,
    p_stamps_required: d.stampsRequired, p_reward_description: d.rewardDescription,
    p_terms_version: TERMS_VERSION, p_privacy_version: PLATFORM_PRIVACY_VERSION,
  });
  // Repetir el mismo envío es seguro: la base devuelve el negocio ya creado.
  if (error) return { ok: false, message: "No hubo respuesta. Vuelve a enviarlo: no se creará dos veces." };
  if (!data?.ok) {
    if (data?.code === "not_authenticated" || data?.code === "mfa_required") redirect(SIGNUP_PATH);
    const message = signupErrorMessage(data?.code);
    return { ok: false, message, fieldErrors: data?.code === "slug_taken" || data?.code === "slug_reserved" ? { slug: message } : undefined };
  }
  await rememberBusiness(z.uuid().parse(data.business_id));
  redirect("/inicio?nuevo=1");
}
