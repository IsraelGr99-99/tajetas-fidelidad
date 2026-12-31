import "server-only";
import { isLive } from "@/domain/billing/subscription";
import { logBilling, stripeErrorCode } from "./stripe";
import { type BillingDeps, syncBusiness } from "./sync";

export type ReconcileResult = { ok: boolean; reviewed: number; fixed: number; failed: number; remaining: number; swept: boolean };

/**
 * Conciliación por lotes (ADR-044). Primero cada negocio con cliente en Stripe; cuando no queda ninguno, recorre las
 * suscripciones vivas de Stripe para hallar las que aquí no existen. Se corta por tiempo: la siguiente llamada sigue.
 */
export async function reconcile(deps: BillingDeps, options: { limit?: number; budgetMs?: number; pages?: number } = {}): Promise<ReconcileResult> {
  const { stripe, db, config } = deps;
  const livemode = config.mode === "live";
  const deadline = Date.now() + (options.budgetMs ?? 40_000);
  const total: ReconcileResult = { ok: true, reviewed: 0, fixed: 0, failed: 0, remaining: 0, swept: false };
  let lastCode: string | null = null;
  const review = async (businessId: string) => {
    const result = await syncBusiness(deps, businessId, "reconcile");
    total.reviewed += 1;
    if (!result.ok) {
      total.failed += 1;
      lastCode = result.code;
    } else if (result.changed) total.fixed += 1;
  };

  const batch = await db("billing_reconcile_batch", { p_livemode: livemode, p_limit: options.limit ?? 20 });
  const ids = batch.business_ids as string[];
  for (const [index, id] of ids.entries()) {
    if (Date.now() > deadline) {
      total.remaining += ids.length - index;
      break;
    }
    await review(id);
  }
  total.remaining += batch.remaining as number;

  let cursor = batch.sweep_cursor as string | null;
  if (batch.sweep_due && total.remaining === 0) {
    try {
      for (let page = 0; page < (options.pages ?? 5) && Date.now() < deadline; page += 1) {
        // Sin `status`, Stripe devuelve todas las que no están canceladas.
        const list = await stripe.subscriptions.list({ limit: 100, ...(cursor ? { starting_after: cursor } : {}) });
        const items = list.data.filter((s) => isLive(s.status) && s.items.data.some((item) => config.acceptedPrices.has(item.price.id)))
          .map((s) => ({ id: s.id, customer: typeof s.customer === "string" ? s.customer : s.customer.id }));
        const check = await db("billing_check_remote", { p_livemode: livemode, p_items: items });
        for (const id of check.unknown as string[]) await db("billing_add_notice", { p_business_id: null, p_kind: "orphan_subscription", p_external_id: id });
        for (const id of check.resync as string[]) await review(id);
        cursor = list.has_more ? list.data.at(-1)!.id : null;
        if (!cursor) {
          total.swept = true;
          break;
        }
      }
    } catch (error) {
      lastCode = stripeErrorCode(error);
      cursor = null; // El cursor pudo quedar apuntando a algo borrado: la próxima vez empieza de nuevo.
      total.failed += 1;
      logBilling("sweep", { code: lastCode });
    }
  }
  total.ok = total.failed === 0;
  await db("billing_finish_reconcile", { p_error: lastCode, p_sweep_cursor: cursor, p_sweep_done: total.swept });
  return total;
}
