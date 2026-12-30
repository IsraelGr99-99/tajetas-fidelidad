import { z } from "zod";
import { missingPrivacyData } from "@/domain/customer/business-profile";
import { customerPaths, isValidBusinessSlug } from "@/domain/customer/business-route";
import { emailSchema } from "@/domain/customer/contact";
import { rpcErrorMessage } from "@/domain/loyalty/messages";

/**
 * Contratos y reglas de presentación del panel de plataforma (ADR-038). Los límites son
 * los de `20261231110000_panel_plataforma.sql`, que los vuelve a comprobar.
 */
export const PLATFORM_PAGE_SIZE = 20;

/** Recompensa genérica con la que nacen los negocios DEMO: cuenta como «sin definir». */
export const GENERIC_REWARD = "Una recompensa de cortesía";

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
    created_at: z.string(), has_owner: z.boolean(), branches: count, customers: count, cards: count,
  })),
});

export const platformBusinessSchema = z.object({
  id: z.uuid(), slug: z.string(), name: z.string(), is_demo: z.boolean(), enrollment_open: z.boolean(), created_at: z.string(),
  has_logo: z.boolean(), brand_headline: z.string().nullable(), brand_description: z.string().nullable(),
  privacy_responsible: z.string().nullable(), privacy_address: z.string().nullable(), privacy_email: z.string().nullable(),
  program: z.object({ version: count, stamps_required: count, reward_description: z.string() }).nullable(),
  has_owner: z.boolean(),
  owner_invitation: z.object({ email: z.string(), display_name: z.string(), created_at: z.string() }).nullable(),
  counts: z.object({ branches: count, staff: count, products: count, eligible_products: count, customers: count, cards: count }),
});
export type PlatformBusiness = z.infer<typeof platformBusinessSchema>;

/** Datos de privacidad que faltan para poder abrir el registro. */
export function missingPrivacy(b: Pick<PlatformBusiness, "privacy_responsible" | "privacy_address" | "privacy_email">): string[] {
  return missingPrivacyData({ privacyResponsible: b.privacy_responsible, privacyAddress: b.privacy_address, privacyEmail: b.privacy_email });
}

export type LaunchStep = { id: "owner" | "brand" | "privacy" | "program" | "products" | "enrollment"; label: string; done: boolean; detail: string };

/** Lista de puesta en marcha. Cada paso dice qué falta y quién lo hace. */
export function launchChecklist(b: PlatformBusiness): LaunchStep[] {
  const brandMissing = [b.has_logo ? null : "logotipo", b.brand_description ? null : "descripción de la página"].filter((v): v is string => v !== null);
  const privacyMissing = missingPrivacy(b);
  const programReady = b.program !== null && b.program.reward_description !== GENERIC_REWARD;
  const eligible = b.counts.eligible_products;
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
      id: "program", label: "Programa", done: programReady,
      detail: !b.program ? "No hay un programa activo." : programReady ? `${b.program.stamps_required} sellos: ${b.program.reward_description}` : "Todavía tiene la recompensa genérica de ejemplo.",
    },
    {
      id: "products", label: "Productos o servicios", done: eligible > 0,
      detail: eligible > 0 ? `${eligible} ${eligible === 1 ? "suma" : "suman"} sello.` : "Falta al menos uno activo que sume sello. Se agregan en Catálogo.",
    },
    {
      id: "enrollment", label: "Registro de clientes abierto", done: b.enrollment_open,
      detail: b.enrollment_open ? "Cualquier persona con el enlace puede sacar su tarjeta." : "Nadie puede sacar su tarjeta todavía.",
    },
  ];
}

const PLATFORM_ERRORS: Record<string, string> = {
  forbidden: "Tu cuenta ya no administra la plataforma.",
  mfa_required: "Confirma tu verificación en dos pasos y vuelve a intentarlo.",
  not_found: "Ese negocio ya no existe.",
  slug_taken: "Ese enlace ya lo usa otro negocio. Escribe uno distinto.",
  has_cards: "Ya hay tarjetas con este enlace: cambiarlo dejaría sin servicio los códigos QR y los pases entregados.",
  privacy_incomplete: "Faltan datos de privacidad. Complétalos en Marca y textos antes de abrir el registro.",
  legal_review_required: "Confirma que un abogado revisó el aviso de privacidad de este negocio.",
  owner_exists: "Este negocio ya tiene dueño. Su equipo se administra desde su propia consola.",
  owner_is_platform_admin: "Ese correo administra la plataforma, así que no puede ser dueño de un negocio: vería los datos de sus clientes. Usa el correo del cliente.",
  invitation_closed: "Ya no hay una invitación pendiente. Actualiza la página.",
};

export function platformErrorMessage(code: unknown): string {
  return (typeof code === "string" && PLATFORM_ERRORS[code]) || rpcErrorMessage(code);
}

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
    "Después completa tu marca, tus datos de privacidad y tus productos.",
  ].join("\n");
}
