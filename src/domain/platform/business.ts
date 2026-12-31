import { z } from "zod";
import { missingPrivacyData } from "@/domain/customer/business-profile";
import { customerPaths, isValidBusinessSlug } from "@/domain/customer/business-route";
import { emailSchema } from "@/domain/customer/contact";
import { missingProgramData } from "@/domain/loyalty/campaign";
import { rpcErrorMessage } from "@/domain/loyalty/messages";
import { stampsText } from "@/domain/loyalty/stamps";
import { platformBillingSchema } from "@/domain/billing/status";
import { attentionSchema, usageSchema } from "@/domain/platform/overview";
import { platformSubscriptionSchema, subscriptionSchema } from "@/domain/subscription/subscription";

/**
 * Contratos y reglas de presentación del panel de plataforma (ADR-038). Los límites son
 * los de `20261231110000_panel_plataforma.sql`, que los vuelve a comprobar.
 */
export const PLATFORM_PAGE_SIZE = 20;

const plain = (min: number, max: number, empty: string) =>
  z.string().trim().min(min, empty).max(max, `Máximo ${max} caracteres.`).regex(/^[^<>\p{Cc}]*$/u, "Usa solo texto, sin etiquetas ni signos < >.");

export const slugSchema = z.string().trim().refine(isValidBusinessSlug, "Usa minúsculas, números y guiones (máximo 60), por ejemplo heladeria-sol.");

export const ownerSchema = z.object({
  ownerName: plain(1, 80, "Escribe el nombre de la persona dueña."),
  ownerEmail: emailSchema,
});

export const createBusinessSchema = ownerSchema.extend({
  name: plain(2, 120, "Escribe el nombre del negocio (mínimo 2 caracteres)."),
  slug: slugSchema,
  branchName: plain(2, 120, "Escribe el nombre de la sucursal (mínimo 2 caracteres)."),
  stampsRequired: z.string().trim().regex(/^\d{1,2}$/, "Escribe un número entre 1 y 50.").transform(Number)
    .refine((n) => n >= 1 && n <= 50, "Escribe un número entre 1 y 50."),
  rewardDescription: plain(3, 160, "Describe la recompensa (mínimo 3 caracteres)."),
});

/** Contrato de `get_platform_context()`. */
export const platformContextSchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), is_admin: z.boolean(), mfa_pending: z.boolean(), mfa_enrolled: z.boolean() }),
  z.object({ ok: z.literal(false), code: z.string() }),
]);

const count = z.number().int().nonnegative();
export const platformListSchema = z.object({
  ok: z.literal(true),
  total: count,
  businesses: z.array(z.object({
    id: z.uuid(), slug: z.string(), name: z.string(), is_demo: z.boolean(), enrollment_open: z.boolean(),
    created_at: z.string(), has_owner: z.boolean(),
    subscription: subscriptionSchema.nullable().default(null),
    usage: usageSchema,
    attention: z.array(attentionSchema),
  })),
});

export const platformBusinessSchema = z.object({
  id: z.uuid(), slug: z.string(), name: z.string(), is_demo: z.boolean(), enrollment_open: z.boolean(), created_at: z.string(),
  has_logo: z.boolean(), brand_headline: z.string().nullable(), brand_description: z.string().nullable(),
  privacy_responsible: z.string().nullable(), privacy_address: z.string().nullable(), privacy_email: z.string().nullable(),
  program: z.object({ version: count, stamps_required: count, reward_description: z.string(), stamp_conditions: z.string().nullable().default(null) }).nullable(),
  has_owner: z.boolean(),
  owner_invitation: z.object({ email: z.string(), display_name: z.string(), created_at: z.string() }).nullable(),
  counts: z.object({ branches: count, staff: count, customers: count, cards: count }),
  subscription: platformSubscriptionSchema.nullable().default(null),
  billing: platformBillingSchema.nullable().default(null),
  // Nulos si la app se publicó antes que la migración del panel.
  usage: usageSchema.nullable().default(null),
  attention: z.array(attentionSchema).default([]),
});
export type PlatformBusiness = z.infer<typeof platformBusinessSchema>;

/** Datos de privacidad que faltan para poder abrir el registro. */
export function missingPrivacy(b: Pick<PlatformBusiness, "privacy_responsible" | "privacy_address" | "privacy_email">): string[] {
  return missingPrivacyData({ privacyResponsible: b.privacy_responsible, privacyAddress: b.privacy_address, privacyEmail: b.privacy_email });
}

export type LaunchStep = { id: "owner" | "brand" | "privacy" | "program" | "enrollment"; label: string; done: boolean; detail: string };

/** Lista de puesta en marcha. Cada paso dice qué falta y quién lo hace. */
export function launchChecklist(b: PlatformBusiness): LaunchStep[] {
  const brandMissing = [b.has_logo ? null : "logotipo", b.brand_description ? null : "descripción de la página"].filter((v): v is string => v !== null);
  const privacyMissing = missingPrivacy(b);
  const programMissing = missingProgramData(b.program);
  return [
    {
      id: "owner", label: "La persona dueña aceptó", done: b.has_owner,
      detail: b.has_owner ? "Ya entró y tiene el rol de propietario." : b.owner_invitation ? `Invitación pendiente para ${b.owner_invitation.email}.` : "No hay ninguna invitación vigente.",
    },
    {
      id: "brand", label: "Marca", done: brandMissing.length === 0,
      detail: brandMissing.length ? `Falta: ${brandMissing.join(" y ")}. Se captura en la consola del negocio.` : "Tiene logotipo y descripción.",
    },
    {
      id: "privacy", label: "Datos de privacidad", done: privacyMissing.length === 0,
      detail: privacyMissing.length ? `Falta: ${privacyMissing.join(", ")}. Se captura en Marca y textos.` : "Responsable, domicilio y correo completos.",
    },
    {
      id: "program", label: "Programa completo", done: programMissing.length === 0,
      detail: b.program && programMissing.length === 0 ? `${stampsText(b.program.stamps_required)}: ${b.program.reward_description}` : `Falta: ${programMissing.join(" y ")}. Se captura en Programa.`,
    },
    {
      id: "enrollment", label: "Registro de clientes abierto", done: b.enrollment_open,
      detail: b.enrollment_open ? "Cualquier persona con el enlace puede sacar su tarjeta." : "Nadie puede sacar su tarjeta todavía.",
    },
  ];
}

export const businessAccessSchema = z.object({
  ok: z.literal(true),
  people: z.array(z.object({
    staff_member_id: z.uuid(), display_name: z.string(), role: z.enum(["owner", "admin"]), email: z.string(), devices: count,
    blocked: z.enum(["self", "platform_admin"]).nullable(),
    other_businesses: z.array(z.string()),
    last_reset: z.object({ status: z.enum(["authorized", "running", "done", "failed"]), failed_step: z.string().nullable(), at: z.string() }).nullable(),
  })),
});
export type BusinessAccessPerson = z.infer<typeof businessAccessSchema>["people"][number];
type ResetStatus = NonNullable<BusinessAccessPerson["last_reset"]>["status"];

/** `pending`: quedó a medias y conviene repetirla. */
export function accessResetNote(status: ResetStatus): { text: string; pending: boolean } {
  if (status === "done") return { text: "Última recuperación: completa", pending: false };
  if (status === "failed") return { text: "La última recuperación quedó a medias. Repítela", pending: true };
  return { text: "No hay confirmación de que la última recuperación terminara. Repítela", pending: true };
}

const PLATFORM_ERRORS: Record<string, string> = {
  forbidden: "Tu cuenta ya no administra la plataforma.",
  mfa_required: "Confirma tu verificación en dos pasos y vuelve a intentarlo.",
  not_found: "Ese negocio ya no existe.",
  has_cards: "Ya hay tarjetas con este enlace: cambiarlo dejaría sin servicio los códigos QR y los pases entregados.",
  privacy_incomplete: "Faltan datos de privacidad. Complétalos en Marca y textos antes de abrir el registro.",
  legal_review_required: "Confirma que un abogado revisó el aviso de privacidad de este negocio.",
  owner_exists: "Este negocio ya tiene dueño. Su equipo se administra desde su propia consola.",
  owner_is_platform_admin: "Ese correo administra la plataforma, así que no puede ser dueño de un negocio: vería los datos de sus clientes. Usa el correo del cliente.",
  stale_state: "La suscripción cambió mientras la revisabas. Mira el estado actual y vuelve a intentarlo.",
  invalid_state: "Ese cambio no aplica al estado actual de la suscripción.",
  billing_managed: "Este negocio tiene una suscripción viva. Cancélala primero en Stripe, consulta Stripe desde aquí y vuelve a intentarlo.",
  billing_none: "Este negocio no tiene nada en Stripe todavía.",
  cannot_reset_self: "No puedes quitar tu propio segundo paso desde aquí. Administra tus dispositivos en «Mi acceso».",
  target_is_platform_admin: "Esa persona administra la plataforma. Su acceso no se recupera desde este panel.",
  identity_not_confirmed: "Confirma que comprobaste la identidad de la persona.",
  invitation_closed: "Ya no hay una invitación pendiente. Actualiza la página.",
};

export function platformErrorMessage(code: unknown): string {
  return (typeof code === "string" && PLATFORM_ERRORS[code]) || rpcErrorMessage(code);
}

const reason = plain(5, 300, "Explica el motivo (mínimo 5 caracteres).");

export const secondFactorResetSchema = z.object({ businessId: z.uuid(), staffMemberId: z.uuid(), reason });

export const signupSwitchSchema = z.object({ open: z.enum(["true", "false"]), reason });

export const subscriptionActionSchema = z.object({
  businessId: z.uuid(),
  version: z.string().regex(/^\d{1,9}$/).transform(Number),
  action: z.enum(["extend_trial", "courtesy", "suspend", "resume"]),
  reason,
  days: z.string().regex(/^\d{1,2}$/, "Escribe un número entre 1 y 90.").transform(Number).refine((n) => n >= 1 && n <= 90, "Escribe un número entre 1 y 90.").optional(),
}).refine((v) => (v.action === "extend_trial") === (v.days !== undefined), { path: ["days"], message: "Escribe cuántos días." });

/** Enlace público de un negocio. Lanza si el slug no es válido: nunca se imprime un enlace roto. */
export function businessPublicUrl(appUrl: string, slug: string): string {
  return new URL(customerPaths(slug).home, appUrl).toString();
}

/** Un QR impreso con localhost no le sirve a nadie. */
export function isLocalUrl(url: string): boolean {
  const { hostname } = new URL(url);
  return hostname === "localhost" || hostname.endsWith(".localhost") || hostname === "[::1]" || hostname.startsWith("127.");
}

/** Mensaje para la persona dueña. Lo envía el administrador: la app no manda este correo. */
export function ownerInviteMessage(input: { businessName: string; ownerName: string; email: string; loginUrl: string }): string {
  return [
    `Hola, ${input.ownerName}:`,
    "",
    `Ya puedes entrar a la consola de ${input.businessName} en Loyalty.`,
    "",
    `1. Abre ${input.loginUrl}`,
    `2. Elige «Código por correo» y escribe ${input.email}`,
    "3. Escribe el código que te llegará a ese correo.",
    "4. Activa la verificación en dos pasos con una app de autenticación en tu teléfono.",
    "",
    "Después completa tu marca, tus datos de privacidad y tu programa.",
  ].join("\n");
}
