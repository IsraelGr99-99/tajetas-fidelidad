import "server-only";
import type Stripe from "stripe";
import type { BillingConfig } from "@/domain/billing/config";
import { type RemoteStatus, chooseSubscription, isLive, mapSubscription } from "@/domain/billing/subscription";
import type { BillingDb } from "./db";
import { logBilling, stripeErrorCode } from "./stripe";

export type BillingDeps = { stripe: Stripe; db: BillingDb; config: BillingConfig };
export type SyncSource = "webhook" | "owner" | "platform" | "reconcile" | "checkout";
export type SyncResult =
  | { ok: true; remoteStatus: RemoteStatus | null; live: boolean; changed: boolean }
  | { ok: false; code: string };

/** Marca que deja en Stripe la pausa que puso la plataforma, para no quitar la que alguien puso a mano. */
const PAUSED_BY_PLATFORM = "pausa_plataforma";

/**
 * Única forma de cambiar el estado de pago: pregunta a Stripe por TODAS las suscripciones del cliente y aplica la
 * que manda. No recibe estado de nadie. El número de consulta se toma antes de preguntar: si otra consulta posterior
 * ya se aplicó, la base descarta esta. Así dos entregas simultáneas nunca dejan el estado viejo encima del nuevo.
 */
export async function syncBusiness(deps: BillingDeps, businessId: string, source: SyncSource, eventId: string | null = null): Promise<SyncResult> {
  const { stripe, db, config } = deps;
  const begin = await db("billing_begin_sync", { p_business_id: businessId });
  if (!begin.ok) return { ok: false, code: begin.code ?? "unknown" };
  const ticket = begin.ticket as number;
  const customer = begin.customer_id as string | null;
  const apply = (args: Record<string, unknown>) => db("billing_apply_sync", {
    p_business_id: businessId, p_ticket: ticket, p_source: source, p_event_id: eventId, p_remote_status: null, p_subscription_id: null, p_status: null,
    p_current_period_end: null, p_cancel_at_period_end: null, p_past_due_since: null, p_ended_at: null, p_first_charge_at: null, ...args,
  });
  const fail = async (code: string): Promise<SyncResult> => {
    logBilling("sync", { code, business: businessId, source });
    await db("billing_fail_sync", { p_business_id: businessId, p_ticket: ticket, p_event_id: eventId, p_code: code });
    return { ok: false, code };
  };

  try {
    if (!customer) return { ok: false, code: "billing_none" };
    if (begin.livemode !== (config.mode === "live")) return await fail("mode_mismatch");
    const { data } = await stripe.subscriptions.list({ customer, status: "all", limit: 100, expand: ["data.latest_invoice"] });
    const subscriptionId = begin.subscription_id as string | null;
    const { chosen, ended, problems } = chooseSubscription(data, { businessId, subscriptionId, livemode: config.mode === "live", acceptedPrices: config.acceptedPrices });
    let sub = chosen;
    if (sub && isLive(sub.status) && sub.status !== "incomplete") {
      const paused = sub.pause_collection !== null;
      const ours = Boolean(sub.metadata[PAUSED_BY_PLATFORM]);
      // Suspender el servicio detiene las mensualidades nuevas; reactivarlo las reanuda.
      if (begin.suspended && !paused) {
        sub = await stripe.subscriptions.update(sub.id, { pause_collection: { behavior: "void" }, metadata: { [PAUSED_BY_PLATFORM]: "1" }, expand: ["latest_invoice"] });
      } else if (!begin.suspended && paused && ours) {
        sub = await stripe.subscriptions.update(sub.id, { pause_collection: "", metadata: { [PAUSED_BY_PLATFORM]: "" }, expand: ["latest_invoice"] });
      } else if (!begin.suspended && paused) problems.push({ kind: "collection_paused", externalId: sub.id });
    }
    for (const problem of problems) await db("billing_add_notice", { p_business_id: businessId, p_kind: problem.kind, p_external_id: problem.externalId });
    // Había una guardada y Stripe ya no la muestra: no se inventa un final, se avisa.
    if (subscriptionId && !chosen && !ended) return await fail("subscription_missing");

    let changed = false;
    for (const next of [ended, sub]) {
      if (!next) continue;
      const m = mapSubscription(next);
      const r = await apply({
        p_remote_status: m.remoteStatus, p_subscription_id: m.id, p_status: m.status, p_current_period_end: m.currentPeriodEnd,
        p_cancel_at_period_end: m.cancelAtPeriodEnd, p_past_due_since: m.pastDueSince, p_ended_at: m.endedAt, p_first_charge_at: m.firstChargeAt,
      });
      if (!r.ok) {
        logBilling("sync", { code: r.code ?? "unknown", business: businessId, source });
        return { ok: false, code: r.code ?? "unknown" };
      }
      changed ||= r.changed === true;
    }
    if (!sub) await apply({});
    return { ok: true, remoteStatus: sub?.status ?? null, live: sub !== null && isLive(sub.status), changed };
  } catch (error) {
    return await fail(stripeErrorCode(error));
  }
}
