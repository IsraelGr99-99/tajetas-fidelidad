"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import type { ActionState } from "@/actions/management";
import { createBusinessSchema, ownerSchema, platformErrorMessage, secondFactorResetSchema, signupSwitchSchema, slugSchema, subscriptionActionSchema, PLATFORM_PAGE_SIZE, platformListSchema } from "@/domain/platform/business";
import { syncErrorMessage } from "@/domain/billing/status";
import { parseBusinessQuery } from "@/domain/platform/overview";
import { PLATFORM_PATH } from "@/domain/staff/routes";
import type { PlatformBusinessRow } from "@/components/platform/BusinessList";
import { closeOpenCheckouts } from "@/lib/billing/checkout";
import { billingDeps } from "@/lib/billing/deps";
import { syncBusiness } from "@/lib/billing/sync";
import { runMfaReset } from "@/lib/platform/mfa-reset";
import { requirePlatformAdmin } from "@/lib/platform/session";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/**
 * Acciones del panel de plataforma. Aceptan POST directo, así que cada una vuelve a
 * exigir al administrador con segundo paso, y la RPC decide otra vez sobre el negocio.
 */
type Result = { ok: true; data: Record<string, unknown> } | { ok: false; state: ActionState };

const fail = (message: string, fieldErrors?: Record<string, string>): ActionState => ({ ok: false, message, fieldErrors });

function fromZod(error: z.ZodError): ActionState {
  const fieldErrors: Record<string, string> = {};
  for (const issue of error.issues) fieldErrors[String(issue.path[0] ?? "form")] ??= issue.message;
  return fail("Revisa los campos marcados.", fieldErrors);
}

async function call(fn: string, args: Record<string, unknown>, messages: Record<string, string> = {}): Promise<Result> {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { ok: false, state: fail("El servicio no está configurado.") };
  const { data, error } = await supabase.rpc(fn, args);
  if (error) return { ok: false, state: fail("No se pudo contactar al servidor. Intenta de nuevo.") };
  if (!data?.ok) {
    const message = messages[data?.code] ?? platformErrorMessage(data?.code);
    return { ok: false, state: fail(message, data?.code === "slug_taken" || data?.code === "slug_reserved" ? { slug: message } : undefined) };
  }
  return { ok: true, data };
}

async function change(fn: string, args: Record<string, unknown>, success: string): Promise<ActionState> {
  const result = await call(fn, args);
  // También tras un rechazo: suele significar que la página mostraba un estado viejo.
  revalidatePath(PLATFORM_PATH, "layout");
  return result.ok ? { ok: true, message: success } : result.state;
}

const businessId = (formData: FormData) => z.uuid().safeParse(formData.get("businessId"));
const INVALID = fail("Solicitud inválida. Actualiza la página.");

export async function createBusinessAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requirePlatformAdmin();
  const parsed = createBusinessSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return fromZod(parsed.error);
  const d = parsed.data;
  const result = await call("platform_create_business", {
    p_name: d.name, p_slug: d.slug, p_branch_name: d.branchName, p_stamps_required: d.stampsRequired,
    p_reward_description: d.rewardDescription, p_owner_name: d.ownerName, p_owner_email: d.ownerEmail,
  });
  if (!result.ok) return result.state;
  revalidatePath(PLATFORM_PATH, "layout");
  redirect(`${PLATFORM_PATH}/negocios/${z.uuid().parse(result.data.business_id)}?nuevo=1`);
}

export async function reissueOwnerInvitationAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requirePlatformAdmin();
  const id = businessId(formData);
  if (!id.success) return INVALID;
  const parsed = ownerSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return fromZod(parsed.error);
  return change("platform_reissue_owner_invitation", { p_business_id: id.data, p_owner_name: parsed.data.ownerName, p_owner_email: parsed.data.ownerEmail },
    `Invitación vigente para ${parsed.data.ownerEmail}. Envíale el mensaje con las instrucciones.`);
}

export async function revokeOwnerInvitationAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requirePlatformAdmin();
  const id = businessId(formData);
  if (!id.success) return INVALID;
  return change("platform_revoke_owner_invitation", { p_business_id: id.data }, "Invitación revocada. Ese correo ya no puede entrar a este negocio.");
}

export async function setEnrollmentAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requirePlatformAdmin();
  const id = businessId(formData);
  const open = z.enum(["true", "false"]).safeParse(formData.get("open"));
  if (!id.success || !open.success) return INVALID;
  return change("platform_set_enrollment", { p_business_id: id.data, p_open: open.data === "true", p_legal_reviewed: formData.get("legalReviewed") === "on" },
    open.data === "true" ? "Registro abierto. Tu confirmación quedó en la auditoría." : "Registro cerrado. Las tarjetas existentes no se borran.");
}

export async function changeSlugAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requirePlatformAdmin();
  const id = businessId(formData);
  if (!id.success) return INVALID;
  const slug = slugSchema.safeParse(formData.get("slug") ?? "");
  if (!slug.success) return fail("Revisa el enlace.", { slug: slug.error.issues[0].message });
  return change("platform_change_slug", { p_business_id: id.data, p_slug: slug.data }, "Enlace actualizado. Descarga otra vez el código QR: el anterior ya no funciona.");
}

export async function clearDemoAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requirePlatformAdmin();
  const id = businessId(formData);
  if (!id.success) return INVALID;
  return change("platform_clear_demo", { p_business_id: id.data }, "Listo: este negocio ya no se muestra como demostración.");
}

const firstIssue = (error: z.ZodError) => fail(error.issues[0]?.message ?? "Revisa los datos.");

/** Interruptor global del registro de negocios (ADR-043). */
export async function setSignupsAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requirePlatformAdmin();
  const parsed = signupSwitchSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return firstIssue(parsed.error);
  const open = parsed.data.open === "true";
  return change("platform_set_signups", { p_open: open, p_reason: parsed.data.reason },
    open ? "Registro de negocios abierto. Ya aparece en la portada." : "Registro de negocios cerrado. Los negocios que ya existen no cambian.");
}

const SUBSCRIPTION_DONE = {
  extend_trial: "Prueba extendida.",
  courtesy: "Listo: este negocio queda en cortesía, sin vencimiento.",
  suspend: "Negocio suspendido. Sus clientes todavía pueden canjear lo que ya ganaron.",
  resume: "Negocio reactivado.",
};

export async function setSubscriptionAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requirePlatformAdmin();
  const parsed = subscriptionActionSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return firstIssue(parsed.error);
  const d = parsed.data;
  const result = await change("platform_set_subscription", { p_business_id: d.businessId, p_action: d.action, p_reason: d.reason, p_version: d.version, p_days: d.days ?? null }, SUBSCRIPTION_DONE[d.action]);
  if (!result.ok) return result;
  // El acceso ya cambió en la base. Ahora Stripe: cerrar páginas de pago abiertas y pausar o reanudar mensualidades.
  const problem = await followUpInStripe(d.businessId);
  revalidatePath(PLATFORM_PATH, "layout");
  return problem ? { ok: true, message: `${result.message} No se pudo avisar a Stripe: usa «Consultar Stripe ahora». La conciliación diaria también lo intenta.` } : result;
}

/** Verdadero si algo quedó sin avisar a Stripe. */
async function followUpInStripe(id: string): Promise<boolean> {
  const deps = billingDeps();
  if (!deps) return false;
  try {
    await closeOpenCheckouts(deps, id);
    const synced = await syncBusiness(deps, id, "platform");
    return !synced.ok && synced.code !== "not_found" && synced.code !== "billing_none";
  } catch {
    return true;
  }
}

/** Vuelve a preguntar a Stripe por un negocio. No cambia nada en Stripe salvo la pausa que toque por suspensión. */
export async function refreshBusinessBillingAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requirePlatformAdmin();
  const id = businessId(formData);
  if (!id.success) return INVALID;
  const allowed = await call("platform_authorize_billing_sync", { p_business_id: id.data });
  if (!allowed.ok) return allowed.state;
  const deps = billingDeps();
  if (!deps) return fail("El cobro no está configurado en este entorno (docs/cobros.md).");
  const result = await syncBusiness(deps, id.data, "platform").catch(() => ({ ok: false as const, code: "unknown" }));
  revalidatePath(PLATFORM_PATH, "layout");
  if (!result.ok) return fail(syncErrorMessage(result.code));
  return { ok: true, message: result.changed ? "Stripe tenía datos más nuevos: el estado quedó corregido." : "Todo coincide con Stripe." };
}

export async function resolveBillingNoticeAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requirePlatformAdmin();
  const id = z.string().regex(/^\d{1,15}$/).safeParse(formData.get("noticeId"));
  if (!id.success) return INVALID;
  return change("platform_resolve_billing_notice", { p_notice_id: Number(id.data) }, "Pendiente marcado como revisado.");
}

/**
 * Quita el segundo paso de quien perdió su teléfono (ADR-045). La base decide si se puede y a quién; solo con su
 * autorización se usa la API de administración de Auth.
 */
export async function resetSecondFactorAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requirePlatformAdmin();
  const parsed = secondFactorResetSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return firstIssue(parsed.error);
  const admin = createSupabaseAdminClient();
  if (!admin) return fail("Falta configurar la llave de servidor de Supabase. No se cambió nada.");
  const allowed = await call("platform_authorize_mfa_reset", {
    p_business_id: parsed.data.businessId, p_staff_member_id: parsed.data.staffMemberId, p_reason: parsed.data.reason, p_identity_checked: formData.get("legalReviewed") === "on",
  }, { not_found: "Esa persona ya no es dueña ni administradora activa de este negocio." });
  if (!allowed.ok) return allowed.state;
  const result = await runMfaReset(admin, z.uuid().parse(allowed.data.reset_id));
  revalidatePath(PLATFORM_PATH, "layout");
  if (!result.ok) return fail("La recuperación quedó a medias y así consta en la bitácora. Repítela: es seguro volver a hacerlo.");
  return { ok: true, message: result.recorded
    ? "Segundo paso quitado y sesiones cerradas. Pídele que entre ahora con el código por correo e inscriba su app."
    : "Segundo paso quitado y sesiones cerradas, pero no se pudo anotar el resultado. Repítelo para que conste." };
}

export type OwnerSearchResult = { ok: true; total: number; businesses: PlatformBusinessRow[] } | { ok: false; message: string };

/** Busca por el correo del dueño. Por POST: el correo no queda en la URL ni en la bitácora (la base solo anota la consulta). */
export async function findBusinessByOwnerAction(formData: FormData): Promise<OwnerSearchResult> {
  await requirePlatformAdmin();
  const email = z.string().trim().max(120).regex(/^[^@\s]{3,}@[^@\s]*$/).safeParse(formData.get("q"));
  if (!email.success) return { ok: false, message: "Escribe el correo completo, o al menos hasta la arroba (mínimo 3 letras antes)." };
  const { state, filter, sort } = parseBusinessQuery({ estado: String(formData.get("estado") ?? ""), ver: String(formData.get("ver") ?? ""), orden: String(formData.get("orden") ?? "") });
  const result = await call("platform_search_businesses", { p_search: email.data, p_state: state, p_filter: filter, p_sort: sort, p_limit: PLATFORM_PAGE_SIZE, p_offset: 0 });
  if (!result.ok) return { ok: false, message: result.state.message ?? "No se pudo buscar." };
  const parsed = platformListSchema.safeParse(result.data);
  return parsed.success ? { ok: true, total: parsed.data.total, businesses: parsed.data.businesses } : { ok: false, message: "No se pudo interpretar la respuesta. Actualiza la página." };
}
