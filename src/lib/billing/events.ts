import "server-only";
import type Stripe from "stripe";
import { isLive } from "@/domain/billing/subscription";
import { logBilling, stripeErrorCode } from "./stripe";
import { type BillingDeps, syncBusiness } from "./sync";

/** Avisos a los que hay que suscribir el destino en Stripe. Cualquier otro se responde 200 y no se guarda. */
export const SYNC_EVENTS: ReadonlySet<string> = new Set([
  "checkout.session.completed",
  "customer.subscription.created", "customer.subscription.updated", "customer.subscription.deleted",
  "customer.subscription.paused", "customer.subscription.resumed",
  "invoice.paid", "invoice.payment_failed", "invoice.payment_action_required", "invoice.finalization_failed",
]);
export const NOTICE_EVENTS: ReadonlySet<string> = new Set(["charge.refunded", "charge.dispute.created"]);

type Loose = { id?: unknown; customer?: unknown; charge?: unknown; amount_refunded?: unknown; status?: unknown; items?: { data?: { price?: { id?: string } }[] } };
const idOf = (value: unknown): string | null =>
  typeof value === "string" ? value : value && typeof value === "object" && typeof (value as { id?: unknown }).id === "string" ? (value as { id: string }).id : null;

export type EventOutcome = { status: 200 | 400 | 500; code: string };

/**
 * Atiende un aviso con la firma YA verificada. Del contenido solo se usan identificadores: el estado se consulta a
 * Stripe. Responder 500 hace que Stripe reintente hasta por tres días.
 */
export async function handleEvent(deps: BillingDeps, event: Stripe.Event): Promise<EventOutcome> {
  const { stripe, db, config } = deps;
  if (event.livemode !== (config.mode === "live")) return { status: 400, code: "wrong_mode" };
  const notice = NOTICE_EVENTS.has(event.type);
  if (!notice && !SYNC_EVENTS.has(event.type)) return { status: 200, code: "not_needed" };

  try {
    const object = event.data.object as Loose;
    let customer = idOf(object.customer);
    // Una disputa no trae el cliente: se toma de su cargo.
    if (!customer && event.type === "charge.dispute.created") {
      const charge = idOf(object.charge);
      if (charge) customer = idOf((await stripe.charges.retrieve(charge)).customer);
    }
    const received = await db("billing_receive_event", { p_event_id: event.id, p_type: event.type, p_livemode: event.livemode, p_customer_id: customer });
    if (!received.process) return { status: 200, code: "duplicate" };
    const businessId = received.business_id as string | null;

    if (!businessId) {
      const ours = event.type.startsWith("customer.subscription.") && isLive(String(object.status)) && object.items?.data?.some((item) => config.acceptedPrices.has(item.price?.id ?? ""));
      const id = idOf(object);
      if (ours && id) await db("billing_add_notice", { p_business_id: null, p_kind: "orphan_subscription", p_external_id: id });
      await db("billing_finish_event", { p_event_id: event.id, p_status: "ignored", p_code: "unknown_customer" });
      return { status: 200, code: "unknown_customer" };
    }

    if (notice) {
      const dispute = event.type === "charge.dispute.created";
      // Un reembolso parcial posterior del mismo cargo es otro pendiente.
      const externalId = dispute ? idOf(object) : `${idOf(object)}:${String(object.amount_refunded ?? "")}`;
      await db("billing_add_notice", { p_business_id: businessId, p_kind: dispute ? "dispute" : "refund", p_external_id: externalId });
      await db("billing_finish_event", { p_event_id: event.id, p_status: "done", p_code: null });
      return { status: 200, code: "noticed" };
    }

    const result = await syncBusiness(deps, businessId, "webhook", event.id);
    // Un conflicto de identificadores no se arregla reintentando: queda a la vista en el panel.
    if (!result.ok && result.code === "external_id_conflict") return { status: 200, code: result.code };
    return result.ok ? { status: 200, code: result.changed ? "applied" : "unchanged" } : { status: 500, code: result.code };
  } catch (error) {
    const code = stripeErrorCode(error);
    logBilling("event", { code, event: event.id, type: event.type });
    // Si la base responde, queda anotado; si no, Stripe lo reintenta igual.
    await db("billing_finish_event", { p_event_id: event.id, p_status: "failed", p_code: code }).catch(() => {});
    return { status: 500, code };
  }
}
