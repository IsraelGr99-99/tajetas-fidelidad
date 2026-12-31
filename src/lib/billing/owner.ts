import "server-only";
import { PLATFORM_PRIVACY_VERSION, TERMS_VERSION } from "@/domain/business/onboarding";
import { billingAppliesTo } from "@/domain/billing/config";
import { type BillingStatus, type Plan, billingStatusSchema } from "@/domain/billing/status";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { billingConfig, createStripe, readPlan } from "./stripe";

export type OwnerBilling = {
  /** Null: no se pudo leer (por ejemplo, falta la migración). */
  status: BillingStatus | null;
  /** Null: el pago no está configurado, no aplica a este negocio o Stripe no respondió. */
  plan: Plan | null;
  /** Hay llaves para abrir el portal de quien ya contrató, aunque hoy no se venda. */
  configured: boolean;
  testMode: boolean;
};

export async function readOwnerBilling(businessId: string, slug: string): Promise<OwnerBilling> {
  const config = billingConfig();
  const applies = config !== null && billingAppliesTo(config, slug);
  const supabase = await createSupabaseServerClient();
  const [result, plan] = await Promise.all([
    supabase?.rpc("get_billing_status", { p_business_id: businessId, p_terms_version: TERMS_VERSION, p_privacy_version: PLATFORM_PRIVACY_VERSION }),
    applies ? readPlan(createStripe(config, { timeout: 4000 }), config) : null,
  ]);
  const status = billingStatusSchema.safeParse(result?.data);
  return { status: status.success ? status.data : null, plan, configured: config !== null, testMode: config?.mode === "test" };
}
