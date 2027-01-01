import { z } from "zod";
import { NOTICE_LABELS } from "@/domain/billing/status";
import { platformErrorMessage } from "@/domain/platform/business";
import { PLATFORM_AUDIT_PATH } from "@/domain/staff/routes";
import { ACTION_LABELS, STATE_LABELS } from "@/domain/subscription/subscription";

/** Bitácora de la plataforma (ADR-047). Contrato de `platform_audit_log` y cómo se dice cada acción. */
export const auditEntrySchema = z.object({
  id: z.number().int(), action: z.string(), outcome: z.enum(["success", "denied", "rejected", "error"]), at: z.string(),
  actor: z.enum(["admin", "outsider", "system"]), actor_email: z.string().nullable(),
  business_id: z.uuid().nullable(), business_name: z.string().nullable(), subject: z.string().nullable(), reason: z.string().nullable(),
  details: z.record(z.string(), z.unknown()),
});
export type AuditEntry = z.infer<typeof auditEntrySchema>;
export const auditLogSchema = z.object({
  ok: z.literal(true), entries: z.array(auditEntrySchema), has_more: z.boolean(), admins: z.array(z.object({ id: z.uuid(), email: z.string().nullable() })),
});

const ACTIONS: Record<string, string> = {
  "platform.subscription_set": "Cambió una suscripción",
  "platform.business_create": "Agregó un negocio",
  "platform.owner_invite": "Invitó a la persona dueña",
  "platform.owner_invite_revoke": "Revocó la invitación del dueño",
  "platform.enrollment_set": "Cambió el registro de clientes",
  "platform.slug_change": "Cambió el enlace",
  "platform.demo_clear": "Quitó la marca de demostración",
  "platform.mfa_reset": "Recuperación de acceso",
  "platform.billing_sync": "Consultó Stripe",
  "platform.billing_notice": "Marcó un aviso de cobro como revisado",
  "platform.signups_set": "Cambió el registro de negocios",
  "platform.admin_change": "Cambió a un administrador",
};
const VIEWS: Record<string, string> = {
  "platform.home": "Abrió el inicio del panel", "platform.business_list": "Consultó la lista de negocios", "platform.business_view": "Abrió el detalle de un negocio",
  "platform.access_view": "Consultó quién tiene acceso a un negocio", "platform.audit_view": "Consultó la bitácora", "platform.service_view": "Consultó el estado del servicio",
  "platform.billing_overview": "Consultó el resumen de cobro", "platform.notices_view": "Consultó los avisos por correo",
};

export const AUDIT_KINDS = [
  { code: "changes", url: "cambios", label: "Cambios", group: "Tipo" },
  { code: "denied", url: "rechazos", label: "Intentos rechazados", group: "Tipo" },
  { code: "views", url: "consultas", label: "Consultas", group: "Tipo" },
  { code: "all", url: "todo", label: "Todo", group: "Tipo" },
  ...Object.entries(ACTIONS).map(([code, label]) => ({ code, url: code.slice("platform.".length).replaceAll("_", "-"), label, group: "Una acción" })),
];

const plural = (n: unknown) => `${n} ${n === 1 ? "día" : "días"}`;
const word = (value: unknown) => (typeof value === "string" ? value : null);

/** Título y detalle en palabras simples. Una acción nueva sin nombre aquí se muestra con su código: nunca se oculta. */
export function auditText(e: AuditEntry): { title: string; detail: string | null } {
  const d = e.details;
  const refused = e.outcome === "denied" || e.outcome === "rejected";
  const base = ACTIONS[e.action] ?? VIEWS[e.action] ?? `Otra acción (${e.action})`;
  if (refused) {
    const why = d.code === "forbidden" ? "La cuenta no administra la plataforma." : d.code === "mfa_required" ? "Le faltaba confirmar su segundo paso."
      : d.code === "rate_limited" ? "Demasiados intentos seguidos." : platformErrorMessage(d.code);
    return { title: base, detail: `No se hizo. ${why}` };
  }
  switch (e.action) {
    case "platform.subscription_set": {
      const status = (value: unknown) => { const v = (value as { status?: string } | null)?.status; return v === "canceled" ? "Terminada" : STATE_LABELS[v as keyof typeof STATE_LABELS] ?? null; };
      const [before, after] = [status(d.before), status(d.after)];
      return { title: `Suscripción: ${(ACTION_LABELS[word(d.action) ?? ""] ?? "cambio").toLowerCase()}`, detail: [d.days ? `Agregó ${plural(d.days)}.` : null, before && after && before !== after ? `De «${before}» a «${after}».` : null].filter(Boolean).join(" ") || null };
    }
    case "platform.enrollment_set": return { title: d.open ? "Abrió el registro de clientes" : "Cerró el registro de clientes", detail: d.open ? "Confirmó la revisión legal del aviso." : null };
    case "platform.signups_set": return { title: d.open ? "Abrió el registro de negocios" : "Cerró el registro de negocios", detail: null };
    case "platform.slug_change": return { title: base, detail: word(d.before) && word(d.after) ? `De /c/${d.before} a /c/${d.after}.` : null };
    case "platform.admin_change": return { title: d.active ? "Dio acceso de administrador" : "Quitó el acceso de administrador", detail: `Cuenta: ${e.subject ?? "ya eliminada"}.` };
    case "platform.billing_notice": return { title: base, detail: NOTICE_LABELS[word(d.kind) ?? ""] ?? null };
    case "platform.mfa_reset": return {
      title: d.step === "authorized" ? "Autorizó recuperar un acceso" : e.outcome === "success" ? "Terminó la recuperación de un acceso" : "La recuperación de un acceso quedó a medias",
      detail: e.subject ? `Persona: ${e.subject}.` : null };
    default: return { title: base, detail: null };
  }
}

export function auditActor(e: AuditEntry): string {
  if (e.actor === "outsider") return "Una cuenta que no administra la plataforma";
  return e.actor_email ?? (e.actor === "system" ? "Directo en la base o el servidor" : "Administrador con cuenta eliminada");
}

type Params = Record<string, string | string[] | undefined>;
export type AuditQuery = { kind: string; actor: string | null; business: string; from: string | null; to: string | null; before: number | null };
export function parseAuditQuery(params: Params): AuditQuery {
  const one = (name: string) => (typeof params[name] === "string" ? (params[name] as string).trim() : "");
  const date = (name: string) => { const v = z.iso.date().safeParse(one(name)); return v.success ? v.data : null; };
  return {
    kind: AUDIT_KINDS.find((k) => k.url === one("tipo"))?.code ?? "changes",
    actor: z.uuid().safeParse(one("quien")).data ?? null,
    business: one("negocio").slice(0, 120),
    from: date("desde"), to: date("hasta"),
    before: /^[1-9]\d{0,14}$/.test(one("antes")) ? Number(one("antes")) : null,
  };
}
export function auditHref(q: Partial<AuditQuery>): string {
  const params = new URLSearchParams();
  const kind = AUDIT_KINDS.find((k) => k.code === q.kind);
  if (kind && kind.code !== "changes") params.set("tipo", kind.url);
  if (q.actor) params.set("quien", q.actor);
  if (q.business) params.set("negocio", q.business);
  if (q.from) params.set("desde", q.from);
  if (q.to) params.set("hasta", q.to);
  if (q.before) params.set("antes", String(q.before));
  return `${PLATFORM_AUDIT_PATH}${params.size ? `?${params}` : ""}`;
}
