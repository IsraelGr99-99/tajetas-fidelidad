import { z } from "zod";
import { formatDateTime } from "@/lib/format";
import { type Subscription, cancelScheduled, isPaused } from "@/domain/subscription/subscription";
import { rpcErrorMessage } from "@/domain/loyalty/messages";

/** Lo que ve el dueño de su cobro. Contrato de `get_billing_status` (ADR-044). */
export const BILLING_PATH = "/negocio/suscripcion";
export const BILLING_CONFIRM_PATH = `${BILLING_PATH}/confirmacion`;

const date = z.string().nullable();
const remoteStatus = z.enum(["trialing", "active", "past_due", "unpaid", "canceled", "incomplete", "incomplete_expired", "paused"]);

export const billingStatusSchema = z.object({
  ok: z.literal(true),
  terms_accepted_at: date,
  remote_status: remoteStatus.nullable(),
  first_charge_at: date,
  block: z.enum(["already_subscribed", "suspended", "courtesy", "not_found"]).nullable(),
  checkout_trial_end: date,
  has_customer: z.boolean(),
  synced_at: date,
  sync_failed: z.boolean(),
});
export type BillingStatus = z.infer<typeof billingStatusSchema>;

/** Plan que se está vendiendo, leído de Stripe. */
export type Plan = { amountCents: number; taxInclusive: boolean | null };

const sentence = (value: string) => formatDateTime(value).replace(/\.?$/, ".");

/** Cuándo se cobra, dicho antes de pagar. */
export function chargeExplanation(checkoutTrialEnd: string | null, trialEndsAt: string | null): { now: boolean; title: string; detail: string } {
  if (!checkoutTrialEnd) {
    return { now: true, title: "Se cobra hoy", detail: "El primer mes se cobra al confirmar. Tu programa queda funcionando completo en cuanto Stripe nos avise." };
  }
  const moved = trialEndsAt !== null && Date.parse(checkoutTrialEnd) - Date.parse(trialEndsAt) > 60_000;
  return {
    now: false,
    title: `Hoy no se te cobra. Primer cobro: ${sentence(checkoutTrialEnd)}`,
    detail: moved
      ? "Conservas lo que queda de tu prueba. Como termina en menos de dos días, el primer cobro se recorre un poco a tu favor: Stripe pide ese margen."
      : "Conservas todos los días que te quedan de prueba. Registras tu tarjeta ahora y el cobro llega solo ese día. Si cancelas antes, no se te cobra nada.",
  };
}

/** Qué necesita quien ya contrató. `ending`: canceló y sigue funcionando; `ended`: ya terminó aunque Stripe no lo confirme. */
export type ContractView = "ok" | "trouble" | "ending" | "ended" | "suspended" | "unknown";
export function contractView(b: Pick<BillingStatus, "remote_status">, s: Subscription): ContractView {
  if (s.state === "suspended") return "suspended";
  const remote = b.remote_status;
  // «Gracia» con el cobro al corriente es un desfase de minutos entre Stripe y Loyalty: no se afirma ninguna de las dos cosas.
  if (remote === "active" || remote === "trialing") return isPaused(s.access) ? "ended" : cancelScheduled(s) ? "ending" : s.access === "grace" ? "unknown" : "ok";
  if (remote === null || remote === "canceled" || remote === "incomplete_expired") return isPaused(s.access) ? "ended" : "unknown";
  return "trouble";
}

/** La columna de pago, dicha con el mismo estado que muestra la otra columna (QA-04). */
export function contractExplanation(b: Pick<BillingStatus, "remote_status" | "first_charge_at">, s: Subscription): string {
  const until = s.redeem_from ? sentence(s.redeem_from) : null;
  switch (contractView(b, s)) {
    case "suspended": return "La plataforma suspendió este negocio. Mientras tanto no se cobran mensualidades nuevas.";
    case "ended": return `Tu suscripción terminó${until ? ` el ${until}` : "."} No habrá más cobros. Si quieres volver a contratar, actualiza esta página en unos minutos.`;
    case "ending": return `${b.remote_status === "trialing" ? "Cancelaste durante tu prueba: no se te cobró nada y no habrá ningún cobro." : "Cancelaste tu suscripción: no habrá más cobros."}${until ? ` Todo funciona hasta el ${until}` : ""}`;
    case "unknown": return "Todavía no podemos confirmar el detalle de tu pago. Tu acceso no cambia; actualiza la página en unos minutos.";
    case "trouble": return remoteExplanation(b) + (cancelScheduled(s) && !isPaused(s.access) && until ? ` Además cancelaste: la suscripción termina el ${until}` : "");
    default: return b.remote_status === "trialing" && !b.first_charge_at ? "Tu tarjeta quedó registrada en Stripe." : remoteExplanation(b);
  }
}

/** Estado del cobro en una frase, recién contratado o sin más contexto. */
export function remoteExplanation(b: Pick<BillingStatus, "remote_status" | "first_charge_at">): string {
  switch (b.remote_status) {
    case "trialing": return b.first_charge_at ? `Tu tarjeta quedó registrada. El primer cobro será el ${sentence(b.first_charge_at)}` : "Tu tarjeta quedó registrada y tu suscripción está programada para terminar sin ningún cobro.";
    case "active": return "Tu suscripción está al corriente y se renueva sola cada mes hasta que la canceles.";
    case "past_due": return "No se pudo cobrar tu mensualidad. Actualiza tu tarjeta o paga la factura pendiente en Stripe.";
    case "unpaid": return "Hay una factura sin pagar y Stripe ya no la reintenta. Págala con otra tarjeta para volver a quedar al corriente.";
    case "paused": return "Tu cobro está en pausa y por eso cuenta como vencido. Reanúdalo en Stripe para que tu programa siga funcionando.";
    case "incomplete": return "Tu banco todavía no confirma el primer pago. Termínalo en Stripe; si no se completa en un día, caduca sin cobrarte.";
    default: return "Tu suscripción terminó.";
  }
}

const BILLING_ERRORS: Record<string, string> = {
  terms_required: "Primero acepta los términos y el aviso de privacidad.",
  already_subscribed: "Este negocio ya tiene una suscripción. No se creó otra: revisa el estado en esta página.",
  courtesy: "Tu negocio está en cortesía: no necesitas pagar.",
  suspended: "La plataforma suspendió este negocio y mientras tanto no se puede contratar.",
  charge_changed: "La fecha de tu primer cobro cambió mientras leías la página. Revísala otra vez antes de continuar.",
  mode_mismatch: "El pago no está disponible para este negocio. Avísanos para corregirlo; no se te cobró nada.",
  business_changed: "Cambiaste de negocio en otra pestaña. Actualiza la página y comprueba cuál quieres pagar.",
  unavailable: "El pago todavía no está disponible. No se te cobró nada.",
  busy: "Se está abriendo tu página de pago en otra pestaña. Espera unos segundos e inténtalo de nuevo.",
  stripe: "Stripe no respondió. No se te cobró nada; inténtalo de nuevo en un momento.",
};
export function billingErrorMessage(code: unknown): string {
  return (typeof code === "string" && BILLING_ERRORS[code]) || rpcErrorMessage(code);
}

// ---- Panel de plataforma ----
export const NOTICE_LABELS: Record<string, string> = {
  refund: "Se reembolsó un cobro. El servicio sigue activo: decide si corresponde cancelar.",
  dispute: "Contracargo: el banco disputó un cobro. Responde en Stripe antes de la fecha límite. El servicio sigue activo.",
  duplicate_subscription: "Hay más de una suscripción viva para este negocio. Cancela la sobrante en Stripe y reembolsa si cobró de más.",
  orphan_subscription: "Hay una suscripción viva en Stripe que no corresponde a ningún negocio. Revísala: puede estar cobrando sin servicio.",
  wrong_price: "Hay una suscripción con un precio que esta aplicación no reconoce. No se aplicó.",
  wrong_business: "Hay una suscripción de este cliente marcada para otro negocio. No se aplicó.",
  collection_paused: "Alguien pausó el cobro a mano en Stripe. El servicio sigue activo sin cobrar.",
};

export const REMOTE_LABELS: Record<string, string> = {
  trialing: "Contratada, con días de prueba por usar", active: "Al corriente", past_due: "Cobro fallido, en reintentos", unpaid: "Sin pagar, sin más reintentos",
  canceled: "Terminada", incomplete: "Primer pago sin completar", incomplete_expired: "Primer pago caducado", paused: "En pausa",
};

const SYNC_ERRORS: Record<string, string> = {
  stripe_unreachable: "Stripe no respondió.", stripe_error: "Stripe respondió con un error.", mode_mismatch: "El negocio se dio de alta en Stripe con llaves del otro modo (prueba o real).",
  billing_none: "Este negocio no tiene nada en Stripe todavía.", db_unavailable: "No hubo conexión con la base de datos.", stripe_auth: "Stripe rechazó la llave configurada.", stripe_permission: "A la llave restringida le falta un permiso.",
  stripe_rate_limited: "Stripe pidió esperar por exceso de consultas.", external_id_conflict: "La suscripción de Stripe no coincide con la guardada para este negocio.",
  subscription_missing: "La suscripción guardada ya no aparece en Stripe para este cliente.",
};
export const syncErrorMessage = (code: string) => SYNC_ERRORS[code] ?? `La última consulta falló (${code}).`;

const notice = z.object({ id: z.number().int(), kind: z.string(), at: z.string() });
export const platformBillingSchema = z.object({
  livemode: z.boolean(),
  remote_status: remoteStatus.nullable(),
  subscription_id: z.string().nullable(),
  first_charge_at: date, synced_at: date, sync_error: z.string().nullable(), sync_error_at: date,
  checkout_open: z.boolean(),
  last_event: z.object({ type: z.string(), status: z.enum(["pending", "done", "ignored", "failed"]), code: z.string().nullable(), at: z.string() }).nullable(),
  notices: z.array(notice),
});
export type PlatformBilling = z.infer<typeof platformBillingSchema>;

export const billingOverviewSchema = z.object({
  ok: z.literal(true), last_finished_at: date, last_error: z.string().nullable(), accounts: z.number().int(),
  attention: z.array(z.object({ id: z.uuid(), name: z.string(), sync_error: z.string().nullable(), notices: z.number().int() })),
  orphans: z.array(notice.extend({ external_id: z.string() })),
});
export type BillingOverview = z.infer<typeof billingOverviewSchema>;

/** Sin conciliación en más de 26 horas hay que avisar: nadie está corrigiendo avisos perdidos. */
export const reconcileIsLate = (lastFinishedAt: string | null, now: number) => lastFinishedAt === null || now - Date.parse(lastFinishedAt) > 26 * 3_600_000;
