import type Stripe from "stripe";

/**
 * Traducción de una suscripción de Stripe al estado de Loyalty (ADR-044). Funciones puras.
 *
 * | Stripe             | Aquí        | Por qué                                                                        |
 * | trialing           | active      | Contrató durante su prueba: conserva los días y el primer cobro ya está fechado |
 * | active             | active      | Al corriente                                                                    |
 * | past_due           | past_due    | Falló un cobro y Stripe reintenta: 7 días de gracia y luego solo canje          |
 * | unpaid             | past_due    | Stripe dejó de reintentar; el reloj sigue desde el primer fallo, no se reinicia |
 * | paused             | past_due    | No se cobra; la suscripción existe y puede reanudarse. Nadie usa gratis sin fin |
 * | canceled           | canceled    | Terminó: solo canje durante 60 días                                             |
 * | incomplete         | (sin cambio)| El primer pago no se completa: no da acceso ni quita el que ya tenía            |
 * | incomplete_expired | (sin cambio)| Nunca se cobró nada: como si no hubiera contratado                              |
 */
export type RemoteStatus = Stripe.Subscription.Status;
export type LocalStatus = "active" | "past_due" | "canceled";

export const STATUS_MAP: Record<RemoteStatus, LocalStatus | null> = {
  trialing: "active", active: "active", past_due: "past_due", unpaid: "past_due", paused: "past_due",
  canceled: "canceled", incomplete: null, incomplete_expired: null,
};

/** Sin terminar: mientras exista una así no se contrata otra. */
export const isLive = (status: string) => status !== "canceled" && status !== "incomplete_expired" && status in STATUS_MAP;

export type MappedSubscription = {
  id: string;
  remoteStatus: RemoteStatus;
  status: LocalStatus | null;
  currentPeriodEnd: string;
  cancelAtPeriodEnd: boolean;
  pastDueSince: string | null;
  endedAt: string | null;
  firstChargeAt: string | null;
};

const iso = (seconds: number) => new Date(seconds * 1000).toISOString();

export function mapSubscription(sub: Stripe.Subscription): MappedSubscription {
  if (!(sub.status in STATUS_MAP)) throw new Error("stripe_unknown_status");
  // Desde 2025 el fin del periodo está en cada partida, no en la suscripción.
  const ends = sub.items.data.map((item) => item.current_period_end).filter((v) => Number.isFinite(v));
  if (!ends.length) throw new Error("stripe_unexpected_response");
  const status = STATUS_MAP[sub.status];
  // El portal programa la cancelación con `cancel_at`; el panel de Stripe puede usar `cancel_at_period_end`.
  const scheduled = status !== "canceled" && (sub.cancel_at !== null || sub.cancel_at_period_end);
  const invoice = typeof sub.latest_invoice === "object" ? sub.latest_invoice : null;
  return {
    id: sub.id,
    remoteStatus: sub.status,
    status,
    currentPeriodEnd: iso(sub.cancel_at ?? Math.max(...ends)),
    cancelAtPeriodEnd: scheduled,
    // La factura que no se pudo cobrar fecha el atraso aunque el aviso llegue tarde. La base conserva la primera fecha.
    pastDueSince: status === "past_due" && sub.status !== "paused" && invoice?.status === "open" ? iso(invoice.created) : null,
    endedAt: status === "canceled" && sub.ended_at ? iso(sub.ended_at) : null,
    firstChargeAt: sub.status === "trialing" && !scheduled && sub.trial_end ? iso(sub.trial_end) : null,
  };
}

export type Problem = { kind: "duplicate_subscription" | "wrong_price" | "wrong_business" | "collection_paused"; externalId: string };

/** Elige la suscripción que manda entre todas las del cliente y señala lo que no cuadra. */
export function chooseSubscription(
  subs: Stripe.Subscription[],
  known: { businessId: string; subscriptionId: string | null; livemode: boolean; acceptedPrices: ReadonlySet<string> },
): { chosen: Stripe.Subscription | null; ended: Stripe.Subscription | null; problems: Problem[] } {
  const problems: Problem[] = [];
  const own = subs.filter((sub) => {
    const live = isLive(sub.status);
    if (sub.livemode !== known.livemode) return false;
    if (sub.metadata.business_id !== known.businessId) {
      if (live) problems.push({ kind: "wrong_business", externalId: sub.id });
      return false;
    }
    if (!sub.items.data.length || sub.items.data.some((item) => !known.acceptedPrices.has(item.price.id))) {
      if (live) problems.push({ kind: "wrong_price", externalId: sub.id });
      return false;
    }
    return true;
  });
  const recorded = own.find((sub) => sub.id === known.subscriptionId) ?? null;
  const rank = ["active", "trialing", "past_due", "unpaid", "paused", "incomplete"];
  const live = own.filter((sub) => isLive(sub.status)).sort((a, b) =>
    Number(b === recorded && b.status !== "incomplete") - Number(a === recorded && a.status !== "incomplete")
    || rank.indexOf(a.status) - rank.indexOf(b.status) || a.created - b.created);
  // Una `incomplete` caduca sola a las 23 horas y no cobra: no cuenta como duplicada.
  for (const extra of live.slice(1)) if (extra.status !== "incomplete") problems.push({ kind: "duplicate_subscription", externalId: extra.id });
  // La guardada terminó y hay otra viva: primero se cierra la vieja y luego se aplica la nueva.
  const ended = recorded && !isLive(recorded.status) && live.length ? recorded : null;
  return { chosen: live[0] ?? recorded, ended, problems };
}
