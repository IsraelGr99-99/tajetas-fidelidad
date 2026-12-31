import { z } from "zod";
import { formatDateTime } from "@/lib/format";

/**
 * Suscripción del negocio (ADR-043). El estado lo calcula PostgreSQL al consultar; aquí solo se
 * valida la respuesta y se redactan los avisos. Ocultar o mostrar algo no concede ni quita permisos.
 */
export const TRIAL_DAYS = 14;
export const GRACE_DAYS = 7;
export const REDEEM_ONLY_DAYS = 60;

export const accessSchema = z.enum(["full", "grace", "redeem_only", "closed"]);
export type Access = z.infer<typeof accessSchema>;

/** Lo único que recibe el cliente final. */
export const programStateSchema = z.enum(["open", "redeem_only", "closed"]);
export type ProgramState = z.infer<typeof programStateSchema>;

export const SUBSCRIPTION_STATES = ["trial", "grace", "redeem_only", "closed", "active", "cancel_scheduled", "past_due", "suspended", "courtesy"] as const;
export type SubscriptionState = (typeof SUBSCRIPTION_STATES)[number];

const date = z.string().nullable();
export const subscriptionSchema = z.object({
  state: z.enum(SUBSCRIPTION_STATES),
  access: accessSchema,
  trial_ends_at: date,
  current_period_end: date,
  grace_from: date,
  redeem_from: date,
  closed_from: date,
});
export type Subscription = z.infer<typeof subscriptionSchema>;

export const platformSubscriptionSchema = subscriptionSchema.extend({
  version: z.number().int(),
  status: z.enum(["trial", "courtesy", "active", "past_due", "canceled"]),
  suspended_at: date,
  billing_managed: z.boolean(),
  history: z.array(z.object({ action: z.string().nullable(), reason: z.string().nullable(), at: z.string() })),
});
export type PlatformSubscription = z.infer<typeof platformSubscriptionSchema>;

export const STATE_LABELS: Record<SubscriptionState, string> = {
  trial: "En prueba",
  grace: "En gracia",
  redeem_only: "Solo canje",
  closed: "Cerrada",
  active: "Activa",
  cancel_scheduled: "Termina al final del periodo",
  past_due: "Pago vencido",
  suspended: "Suspendida",
  courtesy: "Cortesía",
};

export const STATE_TONES: Record<SubscriptionState, "ok" | "warn" | "neutral"> = {
  trial: "ok", active: "ok", courtesy: "neutral", cancel_scheduled: "warn", past_due: "warn",
  grace: "warn", redeem_only: "warn", closed: "warn", suspended: "warn",
};

export const isPaused = (access: Access) => access === "redeem_only" || access === "closed";

/**
 * ¿Canceló y falta que termine? Con un pago vencido el estado es «gracia» y no lo dice, pero la fecha en que
 * solo se canjea coincide con el fin del periodo únicamente cuando hay una cancelación programada.
 */
export const cancelScheduled = (s: Subscription) => s.state === "cancel_scheduled" || (s.current_period_end !== null && s.redeem_from === s.current_period_end);

/** ¿El plazo que corre viene de la prueba y no de un pago? */
export const fromTrial = (s: Subscription) => s.grace_from !== null && s.grace_from === s.trial_ends_at;

/** Fechas que le importan al dueño según su estado (QA-21). Sin las de otra etapa. */
export function relevantDates(s: Subscription): [string, string][] {
  const redeem: [string, string | null] = ["Desde aquí solo se canjea lo ya ganado", s.redeem_from];
  const closed: [string, string | null] = [s.access === "closed" ? "El programa quedó cerrado" : "Desde aquí el programa queda cerrado", s.closed_from];
  const rows: [string, string | null][] =
    s.state === "courtesy" ? []
    : s.state === "suspended" ? [closed]
    : s.state === "active" ? [["Fin del periodo actual", s.current_period_end]]
    : s.state === "cancel_scheduled" ? [["Tu suscripción termina", s.redeem_from], closed]
    : [[s.state === "trial" ? "Termina tu prueba" : "Tu prueba terminó", fromTrial(s) ? s.trial_ends_at : null], redeem, closed];
  return rows.filter((row): row is [string, string] => row[1] !== null);
}

/** Lo que viene después, solo para quien lo tiene por delante. Null: pagada, en cortesía o suspendida. */
export function stagesAhead(s: Subscription): { title: string; first: "trial" | "payment" | "end" } | null {
  if (["active", "courtesy", "suspended"].includes(s.state)) return null;
  if (fromTrial(s)) return { title: "Qué pasa si la prueba termina sin suscripción", first: "trial" };
  if (s.grace_from !== null) return { title: "Qué pasa si el pago sigue pendiente", first: "payment" };
  return { title: s.state === "cancel_scheduled" ? "Qué pasa cuando termine tu suscripción" : "Qué pasa después de tu suscripción", first: "end" };
}

/** Días que faltan, redondeados hacia arriba: con 30 horas quedan «2 días»; nunca menos de 1. */
export function daysLeft(until: string, now: number): number {
  return Math.max(1, Math.ceil((Date.parse(until) - now) / 86_400_000));
}

/** Fecha al final de una frase: «6:00 p.m.» ya trae su punto. */
const ending = (value: string | null) => (value ? formatDateTime(value).replace(/\.?$/, ".") : "día que indica tu suscripción.");

export type SubscriptionNotice = { tone: "info" | "warn" | "danger"; title: string; detail: string };

/** Aviso del dueño. Null cuando no hay nada que atender (activa o cortesía). */
export function ownerNotice(s: Subscription, now: number): SubscriptionNotice | null {
  const trialEnded = fromTrial(s);
  if (s.access === "closed") {
    return {
      tone: "danger", title: "Tu programa está cerrado",
      detail: "No se pueden sumar sellos ni canjear recompensas. Tus datos, tus clientes y sus tarjetas se conservan; nada se borró.",
    };
  }
  if (s.access === "redeem_only") {
    const until = s.closed_from;
    return {
      tone: "danger", title: s.state === "suspended" ? "La plataforma suspendió tu programa: solo se canjea lo ya ganado" : "Por ahora solo se canjea lo ya ganado",
      detail: `No se pueden sumar sellos, registrar clientes ni cambiar la configuración.${until ? ` Los canjes siguen disponibles hasta el ${ending(until)}` : ""}`,
    };
  }
  if (s.access === "grace") {
    return {
      tone: "warn", title: trialEnded ? "Tu prueba terminó, pero todo sigue funcionando" : "Tu pago está vencido, pero todo sigue funcionando",
      detail: `Tienes hasta el ${ending(s.redeem_from)} Después tus clientes solo podrán canjear lo que ya ganaron.`,
    };
  }
  if (s.state === "trial" && s.trial_ends_at) {
    const days = daysLeft(s.trial_ends_at, now);
    return { tone: "info", title: days === 1 ? "Te queda 1 día de prueba" : `Te quedan ${days} días de prueba`, detail: `Termina el ${ending(s.trial_ends_at)}` };
  }
  if (s.state === "cancel_scheduled") {
    return { tone: "warn", title: "Tu suscripción está programada para terminar", detail: `No habrá más cobros. Todo funciona hasta el ${ending(s.redeem_from)} Después solo se podrá canjear lo ya ganado.` };
  }
  return null;
}

/** Aviso del resto del personal: qué puede hacer, sin hablar de pagos. */
export function staffNotice(access: Access): SubscriptionNotice | null {
  if (access === "redeem_only") return { tone: "warn", title: "Por ahora solo se canjean recompensas", detail: "No se pueden sumar sellos. El propietario puede ver el motivo en su cuenta." };
  if (access === "closed") return { tone: "warn", title: "El programa está en pausa", detail: "No se pueden sumar sellos ni canjear. El propietario puede ver el motivo en su cuenta." };
  return null;
}

/** Aviso del cliente final: nunca menciona pagos ni suscripciones. */
export function customerNotice(program: ProgramState, rewards: number): { title: string; detail: string } | null {
  if (program === "open") return null;
  if (program === "closed") return { title: "El programa está en pausa", detail: "Por ahora no se suman sellos ni se canjean recompensas. Tu tarjeta y lo que ganaste siguen guardados." };
  return {
    title: "Por ahora no se suman sellos",
    detail: rewards > 0 ? "Puedes canjear lo que ya ganaste. Tus sellos siguen guardados." : "Tus sellos siguen guardados en tu tarjeta.",
  };
}

export const ACTION_LABELS: Record<string, string> = {
  extend_trial: "Extensión de la prueba", courtesy: "Cortesía", suspend: "Suspensión", resume: "Reactivación",
};
