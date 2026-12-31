import { z } from "zod";
import { NOTICE_LABELS, syncErrorMessage } from "@/domain/billing/status";
import { PLATFORM_BUSINESSES_PATH } from "@/domain/staff/routes";
import { daysLeft, SUBSCRIPTION_STATES, type SubscriptionState } from "@/domain/subscription/subscription";
import { formatDate, formatDateTime } from "@/lib/format";

/**
 * Portada y lista del panel (ADR-047). Las cuentas las hace `20270108100000_panel_saas.sql`; aquí se dicen en palabras
 * simples y se enlaza cada número con la lista que lo respalda.
 */
const count = z.number().int().nonnegative();

export const ATTENTION_REASONS = ["payment_overdue", "dispute", "billing_notice", "billing_error", "trial_ended", "trial_ending", "owner_access", "no_program", "no_customers"] as const;
export type AttentionReason = (typeof ATTENTION_REASONS)[number];
export const attentionSchema = z.object({ reason: z.enum(ATTENTION_REASONS), due: z.string(), detail: z.string().nullable() });
export type Attention = z.infer<typeof attentionSchema>;

export const usageSchema = z.object({ customers: count, stamps_30d: count, redeems_30d: count, last_activity_at: z.string().nullable() });
export type Usage = z.infer<typeof usageSchema>;

export const platformHomeSchema = z.object({
  ok: z.literal(true),
  numbers: z.object({
    total: count, demo: count,
    states: z.partialRecord(z.enum(SUBSCRIPTION_STATES), count),
    signups: z.object({ d7: count, d30: count }),
    trials: z.object({ contracted: count, lost: count, running: count, other: count }),
  }),
  attention: z.object({
    total: count,
    reasons: z.partialRecord(z.enum(ATTENTION_REASONS), count),
    items: z.array(attentionSchema.extend({ id: z.uuid(), name: z.string(), others: z.array(z.enum(ATTENTION_REASONS)) })),
  }),
  orphan_notices: count, orphan_events: count, last_reconciled_at: z.string().nullable(),
});
export type PlatformHome = z.infer<typeof platformHomeSchema>;

/** Qué significa cada estado, para quien administra. */
export const STATE_DEFINITIONS: Record<SubscriptionState, string> = {
  trial: "Usa todo gratis y su prueba sigue vigente.",
  active: "Contrató y está al corriente.",
  cancel_scheduled: "Canceló; funciona hasta el final de lo que ya contrató.",
  past_due: "Falló su cobro.",
  grace: "Terminó su prueba o falló su cobro hace menos de 7 días. Todo le funciona.",
  redeem_only: "Se acabó el plazo: solo entrega recompensas ya ganadas, durante 60 días.",
  suspended: "Lo suspendiste tú desde este panel.",
  closed: "Pasaron los 60 días de solo canje, o nunca tuvo suscripción. No puede operar.",
  courtesy: "Lo usa gratis y sin fecha de término porque tú lo decidiste.",
};
/** Orden de lectura: lo sano, lo que está en riesgo y lo que ya no opera. */
export const STATE_ORDER: SubscriptionState[] = ["active", "trial", "courtesy", "cancel_scheduled", "past_due", "grace", "redeem_only", "suspended", "closed"];

export const REASON_LABELS: Record<AttentionReason, string> = {
  payment_overdue: "Pago vencido", dispute: "Contracargo", billing_notice: "Reembolso o aviso de cobro", billing_error: "Cobro sin sincronizar",
  trial_ended: "Prueba terminada", trial_ending: "Prueba por terminar", owner_access: "Dueño sin acceso", no_program: "Sin programa publicado", no_customers: "Sin clientes",
};

/** Filtros de la lista: el código que entiende la base, cómo se ve en la dirección y su nombre. */
export const BUSINESS_FILTERS = [
  { code: "attention", url: "atencion", label: "Con algún pendiente", group: "Necesitan atención" },
  ...([["payment_overdue", "pago-vencido"], ["dispute", "contracargo"], ["billing_notice", "aviso-de-cobro"], ["billing_error", "cobro-sin-sincronizar"], ["trial_ended", "prueba-terminada"],
    ["trial_ending", "prueba-por-terminar"], ["owner_access", "dueno-sin-acceso"], ["no_program", "sin-programa"], ["no_customers", "sin-clientes"]] as const)
    .map(([reason, url]) => ({ code: `attention:${reason}` as const, url, label: REASON_LABELS[reason], group: "Necesitan atención" })),
  { code: "usage:active", url: "con-movimientos", label: "Con movimientos en 30 días", group: "Uso" },
  { code: "usage:idle", url: "sin-movimientos", label: "Sin movimientos en 30 días", group: "Uso" },
  { code: "signup:7", url: "altas-7", label: "Altas de los últimos 7 días", group: "Altas" },
  { code: "signup:30", url: "altas-30", label: "Altas de los últimos 30 días", group: "Altas" },
  { code: "trial:contracted", url: "prueba-contrato", label: "Tuvieron prueba y contrataron", group: "Pruebas" },
  { code: "trial:lost", url: "prueba-sin-contratar", label: "Terminó su prueba sin contratar", group: "Pruebas" },
  { code: "trial:running", url: "prueba-en-curso", label: "Prueba en curso, sin contratar", group: "Pruebas" },
  { code: "trial:other", url: "prueba-cortesia", label: "Tuvieron prueba y pasaron a cortesía", group: "Pruebas" },
  { code: "demo", url: "demostracion", label: "De demostración", group: "Otros" },
] as const;
export type BusinessFilter = (typeof BUSINESS_FILTERS)[number]["code"];

export const BUSINESS_SORTS = [
  { code: "newest", url: "recientes", label: "Alta más reciente" },
  { code: "recent_activity", url: "actividad", label: "Actividad más reciente" },
  { code: "idle_first", url: "inactivos", label: "Más tiempo sin actividad" },
  { code: "stamps", url: "sellos", label: "Más sellos en 30 días" },
  { code: "customers", url: "clientes", label: "Más clientes" },
] as const;

export type BusinessQuery = { q?: string; state?: SubscriptionState | null; filter?: BusinessFilter | null; sort?: (typeof BUSINESS_SORTS)[number]["code"]; page?: number };
type Params = Record<string, string | string[] | undefined>;
const text = (value: string | string[] | undefined) => (typeof value === "string" ? value.trim() : "");

/** Lo que venga en la dirección y no se reconozca se ignora: nunca llega a la base. */
export function parseBusinessQuery(params: Params) {
  return {
    q: text(params.q).slice(0, 120),
    state: SUBSCRIPTION_STATES.find((v) => v === params.estado) ?? null,
    filter: BUSINESS_FILTERS.find((v) => v.url === params.ver)?.code ?? null,
    sort: BUSINESS_SORTS.find((v) => v.url === params.orden)?.code ?? "newest",
    page: /^[1-9]\d{0,3}$/.test(text(params.pagina)) ? Number(params.pagina) : 1,
  } satisfies BusinessQuery;
}

export function businessesHref(query: BusinessQuery = {}): string {
  const params = new URLSearchParams();
  if (query.q) params.set("q", query.q);
  if (query.state) params.set("estado", query.state);
  if (query.filter) params.set("ver", BUSINESS_FILTERS.find((v) => v.code === query.filter)!.url);
  if (query.sort && query.sort !== "newest") params.set("orden", BUSINESS_SORTS.find((v) => v.code === query.sort)!.url);
  if (query.page && query.page > 1) params.set("pagina", String(query.page));
  return `${PLATFORM_BUSINESSES_PATH}${params.size ? `?${params}` : ""}`;
}

export type AttentionView = { tone: "danger" | "warn" | "neutral"; title: string; detail: string; action: string; hash: string };
const days = (n: number) => (n === 1 ? "1 día" : `${n} días`);
const sentence = (value: string) => formatDateTime(value).replace(/\.?$/, ".");
const OWNER_DETAIL: Record<string, [string, string, string, string]> = {
  no_owner: ["Nadie puede entrar como dueño", "No tiene persona dueña ni invitación vigente.", "Invitar al dueño", "dueno"],
  invited: ["El dueño no ha aceptado su invitación", "Han pasado más de 3 días. Vuelve a enviarle el mensaje o corrige su correo.", "Ver la invitación", "dueno"],
  no_second_factor: ["El dueño no puede administrar", "Le falta activar su verificación en dos pasos. Ayúdale a terminar de entrar.", "Ver sus accesos", "accesos"],
};

/** Qué pasa, desde cuándo o hasta cuándo, y a dónde ir para resolverlo. */
export function attentionView(a: Attention, now: number): AttentionView {
  switch (a.reason) {
    case "payment_overdue": return a.detail === "redeem_only"
      ? { tone: "danger", title: "Pago vencido: ya solo puede canjear", detail: `Su gracia terminó el ${sentence(a.due)}`, action: "Revisar su cobro", hash: "cobro-negocio" }
      : { tone: "danger", title: `Pago vencido: ${daysLeft(a.due, now) === 1 ? "le queda" : "le quedan"} ${days(daysLeft(a.due, now))} de gracia`, detail: `Después solo podrá canjear. Límite: ${sentence(a.due)}`, action: "Revisar su cobro", hash: "cobro-negocio" };
    case "dispute": return { tone: "danger", title: "Contracargo sin revisar", detail: `${NOTICE_LABELS.dispute} Llegó el ${formatDate(a.due)}.`, action: "Revisar el contracargo", hash: "cobro-negocio" };
    case "billing_notice": return { tone: "warn", title: a.detail === "refund" ? "Reembolso sin revisar" : "Aviso de cobro sin revisar", detail: `${NOTICE_LABELS[a.detail ?? ""] ?? "Stripe reportó algo que hay que revisar."} Llegó el ${formatDate(a.due)}.`, action: "Revisar el aviso", hash: "cobro-negocio" };
    case "billing_error": return { tone: "warn", title: "Su cobro no se pudo actualizar", detail: `${a.detail && a.detail !== "event" ? syncErrorMessage(a.detail) : "Un aviso de Stripe no se terminó de procesar."} Su acceso no cambió.`, action: "Consultar Stripe", hash: "cobro-negocio" };
    case "trial_ended": return { tone: "warn", title: `Terminó su prueba sin contratar: ${daysLeft(a.due, now) === 1 ? "le queda" : "le quedan"} ${days(daysLeft(a.due, now))} de gracia`, detail: `Después solo podrá canjear. Límite: ${sentence(a.due)}`, action: "Ver su suscripción", hash: "suscripcion" };
    case "trial_ending": return { tone: "warn", title: `Su prueba termina en ${days(daysLeft(a.due, now))}`, detail: `Todavía no contrata. Termina el ${sentence(a.due)}`, action: "Ver su suscripción", hash: "suscripcion" };
    case "owner_access": {
      const [title, detail, action, hash] = OWNER_DETAIL[a.detail ?? ""] ?? OWNER_DETAIL.no_owner;
      return { tone: "warn", title, detail, action, hash };
    }
    case "no_program": return { tone: "neutral", title: "No ha publicado su programa", detail: `Se dio de alta el ${formatDate(a.due)} y todavía no dice qué compras suman sello.`, action: "Ver qué le falta", hash: "puesta-en-marcha" };
    case "no_customers": return { tone: "neutral", title: "Todavía no tiene clientes", detail: `Se dio de alta el ${formatDate(a.due)} y ya publicó su programa.`, action: "Ver qué le falta", hash: "puesta-en-marcha" };
  }
}

/** Pruebas que ya se definieron: contrataron o se les acabó el tiempo. Las que siguen en curso no cuentan todavía. */
export const settledTrials = (t: PlatformHome["numbers"]["trials"]) => t.contracted + t.lost;
