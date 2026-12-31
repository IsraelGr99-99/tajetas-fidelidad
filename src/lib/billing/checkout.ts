import "server-only";
import Stripe from "stripe";
import { BILLING_CONFIRM_PATH, BILLING_PATH } from "@/domain/billing/status";
import { logBilling, stripeErrorCode } from "./stripe";
import { type BillingDeps, syncBusiness } from "./sync";

export type CheckoutResult =
  | { ok: true; url: string }
  /** Ya contrató (quizá en otra pestaña): se manda a la pantalla que lo confirma. */
  | { ok: true; confirm: true }
  | { ok: false; code: string };

const ATTEMPT = "attempt";

/**
 * Página de pago alojada por Stripe para UN negocio. Cliente, precio, fechas y regresos los fija el servidor.
 *
 * Contra dos suscripciones: (1) la base da un solo intento vigente, cuyo número es la llave de idempotencia;
 * (2) antes de crear se pregunta a Stripe si ya hay una suscripción viva; (3) se cierra cualquier página abierta de
 * un intento anterior, y si no se puede cerrar porque ya se pagó, se sincroniza en vez de crear otra; (4) la página
 * solo se entrega si su intento sigue siendo el vigente.
 */
export async function startCheckout(deps: BillingDeps, input: { businessId: string; expectChargeNow: boolean; appUrl: string }): Promise<CheckoutResult> {
  const { stripe, db, config } = deps;
  try {
    for (let round = 0; round < 3; round += 1) {
      const begin = await db("billing_begin_checkout", {
        p_business_id: input.businessId, p_livemode: config.mode === "live", p_price_id: config.priceId, p_expect_charge_now: input.expectChargeNow,
      });
      if (!begin.ok) return { ok: false, code: begin.code ?? "unknown" };
      const attempt = begin.attempt as number;
      let customer = begin.customer_id as string | null;

      if (!customer) {
        const created = await stripe.customers.create(
          // Sin correo ni nombre de personas: el correo para recibos lo escribe el dueño en la página de Stripe.
          { name: begin.business_name as string, metadata: { business_id: input.businessId } },
          { idempotencyKey: `cliente-${input.businessId}-${attempt}` },
        );
        const saved = await db("billing_set_customer", { p_business_id: input.businessId, p_customer_id: created.id });
        if (!saved.ok) return { ok: false, code: "stripe" };
        customer = saved.customer_id as string;
      } else {
        const current = await syncBusiness(deps, input.businessId, "checkout");
        if (!current.ok) return { ok: false, code: "stripe" };
        if (current.live) return { ok: true, confirm: true };
      }

      let reuse: Stripe.Checkout.Session | undefined;
      let paidMeanwhile = false;
      const open = await stripe.checkout.sessions.list({ customer, status: "open", limit: 100 });
      for (const session of open.data) {
        if (session.metadata?.[ATTEMPT] === String(attempt)) reuse = session;
        else if (!(await expireSession(stripe, session.id))) paidMeanwhile = true;
      }
      if (paidMeanwhile) return (await syncBusiness(deps, input.businessId, "checkout")).ok ? { ok: true, confirm: true } : { ok: false, code: "stripe" };

      const session = reuse ?? await stripe.checkout.sessions.create({
        mode: "subscription",
        customer,
        client_reference_id: input.businessId,
        line_items: [{ price: config.priceId, quantity: 1 }],
        allowed_payment_method_types: ["card"],
        adaptive_pricing: { enabled: false },
        payment_method_collection: "always",
        locale: "es-419",
        success_url: new URL(BILLING_CONFIRM_PATH, input.appUrl).toString(),
        cancel_url: new URL(`${BILLING_PATH}?pago=sin-terminar`, input.appUrl).toString(),
        expires_at: begin.expires_at as number,
        metadata: { business_id: input.businessId, [ATTEMPT]: String(attempt) },
        subscription_data: {
          metadata: { business_id: input.businessId },
          ...(begin.trial_end ? { trial_end: begin.trial_end as number } : {}),
        },
      }, { idempotencyKey: `contratar-${input.businessId}-${attempt}` }).catch((error: unknown) => {
        // 409: otra petición con la misma llave sigue en curso. 400: algo cambió desde ese intento y hay que abrir otro.
        if (error instanceof Stripe.errors.StripeIdempotencyError && error.statusCode !== 409) return null;
        throw error;
      });
      if (!session) {
        await db("billing_close_checkout", { p_business_id: input.businessId, p_attempt: attempt });
        continue;
      }

      // La llave de idempotencia devuelve la respuesta original: hay que ver cómo está la página ahora.
      const now = reuse ?? await stripe.checkout.sessions.retrieve(session.id);
      if (now.status === "complete") return (await syncBusiness(deps, input.businessId, "checkout")).ok ? { ok: true, confirm: true } : { ok: false, code: "stripe" };
      if (now.status !== "open" || !now.url) {
        await db("billing_close_checkout", { p_business_id: input.businessId, p_attempt: attempt });
        continue;
      }
      const recorded = await db("billing_record_checkout", { p_business_id: input.businessId, p_attempt: attempt, p_session_id: now.id });
      if (recorded.ok) return { ok: true, url: now.url };
      // Otra petición abrió un intento más nuevo: esta página nadie la verá.
      await expireSession(stripe, now.id);
    }
    return { ok: false, code: "busy" };
  } catch (error) {
    const code = stripeErrorCode(error);
    logBilling("checkout", { code, business: input.businessId });
    if (error instanceof Stripe.errors.StripeError && error.statusCode === 409) return { ok: false, code: "busy" };
    return { ok: false, code: "stripe" };
  }
}

/** Falso si no se pudo cerrar: solo las páginas abiertas se cierran, así que ya se pagó o ya caducó. */
async function expireSession(stripe: Stripe, id: string): Promise<boolean> {
  try {
    await stripe.checkout.sessions.expire(id);
    return true;
  } catch (error) {
    if (!(error instanceof Stripe.errors.StripeInvalidRequestError)) throw error;
    return (await stripe.checkout.sessions.retrieve(id)).status === "expired";
  }
}

/** Tras suspender o dar cortesía: que nadie termine de pagar una página que quedó abierta. */
export async function closeOpenCheckouts(deps: BillingDeps, businessId: string): Promise<void> {
  const begin = await deps.db("billing_begin_sync", { p_business_id: businessId });
  if (!begin.ok || !begin.customer_id) return;
  const open = await deps.stripe.checkout.sessions.list({ customer: begin.customer_id as string, status: "open", limit: 100 });
  for (const session of open.data) await expireSession(deps.stripe, session.id);
}

/** Portal de Stripe: cambiar tarjeta, ver recibos, pagar pendientes y cancelar. */
export async function openPortal(deps: BillingDeps, businessId: string, appUrl: string): Promise<{ ok: true; url: string } | { ok: false; code: string }> {
  try {
    const begin = await deps.db("billing_begin_sync", { p_business_id: businessId });
    if (!begin.ok || !begin.customer_id) return { ok: false, code: "unavailable" };
    if (begin.livemode !== (deps.config.mode === "live")) return { ok: false, code: "mode_mismatch" };
    const session = await deps.stripe.billingPortal.sessions.create({
      customer: begin.customer_id as string, return_url: new URL(`${BILLING_PATH}?portal=volver`, appUrl).toString(), locale: "es-419",
    });
    return { ok: true, url: session.url };
  } catch (error) {
    logBilling("portal", { code: stripeErrorCode(error), business: businessId });
    return { ok: false, code: "stripe" };
  }
}
