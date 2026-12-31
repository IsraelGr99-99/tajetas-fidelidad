"use server";

import { revalidatePath } from "next/cache";
import type { ActionState } from "@/actions/management";
import { PLATFORM_PRIVACY_VERSION, TERMS_VERSION } from "@/domain/business/onboarding";
import { billingAppliesTo } from "@/domain/billing/config";
import { BILLING_CONFIRM_PATH, BILLING_PATH, billingErrorMessage, billingStatusSchema, type BillingStatus } from "@/domain/billing/status";
import { openPortal, startCheckout } from "@/lib/billing/checkout";
import { billingDeps } from "@/lib/billing/deps";
import { readPlan } from "@/lib/billing/stripe";
import { syncBusiness } from "@/lib/billing/sync";
import { serverEnv } from "@/lib/env";
import { getStaffSession } from "@/lib/staff/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/**
 * Acciones del dueño sobre su cobro (ADR-044). Aceptan POST directo: el negocio sale de la sesión verificada y
 * `authorize_billing` vuelve a exigir dueño, segundo paso, términos y límites. El navegador solo dice qué negocio
 * tenía a la vista, para detener el pago si cambió en otra pestaña.
 */
export type RedirectState = ActionState & { url?: string };
export type RefreshResult = { ok: true; status: Pick<BillingStatus, "remote_status" | "first_charge_at"> } | { ok: false; message: string };

const fail = (code: string): RedirectState => ({ ok: false, message: billingErrorMessage(code) });

async function owner(formData?: FormData) {
  const session = await getStaffSession();
  if (session.status !== "staff") return { code: "not_authenticated" } as const;
  const { membership } = session;
  if (membership.role !== "owner" || membership.mfa_pending) return { code: "forbidden" } as const;
  if (formData && formData.get("businessId") !== membership.business_id) return { code: "business_changed" } as const;
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { code: "unavailable" } as const;
  return { supabase, membership };
}
type Owner = Exclude<Awaited<ReturnType<typeof owner>>, { code: string }>;

async function authorize({ supabase, membership }: Owner, action: "checkout" | "portal" | "refresh"): Promise<string | null> {
  const { data, error } = await supabase.rpc("authorize_billing", {
    p_business_id: membership.business_id, p_action: action, p_terms_version: TERMS_VERSION, p_privacy_version: PLATFORM_PRIVACY_VERSION,
  });
  return error ? "unknown" : data?.ok ? null : String(data?.code ?? "unknown");
}

export async function acceptPlatformTermsAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const who = await owner(formData);
  if ("code" in who) return fail(who.code!);
  if (formData.get("terms") !== "on") return { ok: false, message: "Marca la casilla para aceptar." };
  const { data, error } = await who.supabase.rpc("accept_platform_terms", {
    p_business_id: who.membership.business_id, p_terms_version: TERMS_VERSION, p_privacy_version: PLATFORM_PRIVACY_VERSION,
  });
  if (error || !data?.ok) return fail(data?.code ?? "unknown");
  revalidatePath(BILLING_PATH);
  return { ok: true, message: "Quedó registrada tu aceptación." };
}

export async function startCheckoutAction(_prev: RedirectState, formData: FormData): Promise<RedirectState> {
  const who = await owner(formData);
  if ("code" in who) return fail(who.code!);
  const deps = billingDeps();
  if (!deps || !billingAppliesTo(deps.config, who.membership.business_slug) || !(await readPlan(deps.stripe, deps.config))) return fail("unavailable");
  const denied = await authorize(who, "checkout");
  if (denied) return fail(denied);
  const result = await startCheckout(deps, {
    businessId: who.membership.business_id, expectChargeNow: formData.get("chargeNow") === "true", appUrl: serverEnv().NEXT_PUBLIC_APP_URL,
  });
  if (!result.ok) {
    revalidatePath(BILLING_PATH);
    return fail(result.code);
  }
  return { ok: true, message: null, url: "url" in result ? result.url : BILLING_CONFIRM_PATH };
}

export async function openPortalAction(_prev: RedirectState, formData: FormData): Promise<RedirectState> {
  const who = await owner(formData);
  if ("code" in who) return fail(who.code!);
  const deps = billingDeps();
  if (!deps) return fail("unavailable");
  const denied = await authorize(who, "portal");
  if (denied) return fail(denied);
  const result = await openPortal(deps, who.membership.business_id, serverEnv().NEXT_PUBLIC_APP_URL);
  return result.ok ? { ok: true, message: null, url: result.url } : fail(result.code);
}

/** La usa la pantalla de confirmación: el servidor le pregunta a Stripe. Haber vuelto de la página no prueba nada. */
export async function refreshBillingAction(): Promise<RefreshResult> {
  const who = await owner();
  if ("code" in who) return { ok: false, message: billingErrorMessage(who.code) };
  const denied = await authorize(who, "refresh");
  if (denied) return { ok: false, message: billingErrorMessage(denied) };
  const deps = billingDeps();
  if (!deps) return { ok: false, message: billingErrorMessage("unavailable") };
  const synced = await syncBusiness(deps, who.membership.business_id, "owner").catch(() => ({ ok: false as const, code: "unknown" }));
  // Sin cliente en Stripe no hubo ningún intento de pago: no es un fallo.
  if (!synced.ok && synced.code !== "billing_none" && synced.code !== "not_found") return { ok: false, message: "Todavía no logramos consultar a Stripe." };
  const { data } = await who.supabase.rpc("get_billing_status", {
    p_business_id: who.membership.business_id, p_terms_version: TERMS_VERSION, p_privacy_version: PLATFORM_PRIVACY_VERSION,
  });
  const status = billingStatusSchema.safeParse(data);
  if (!status.success) return { ok: false, message: billingErrorMessage("unknown") };
  return { ok: true, status: { remote_status: status.data.remote_status, first_charge_at: status.data.first_charge_at } };
}
