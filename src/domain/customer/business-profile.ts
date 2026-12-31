import { z } from "zod";
import type { ProgramState } from "@/domain/subscription/subscription";
import { DEFAULT_CARD_THEME, type CardTheme } from "@/domain/loyalty/branding";

/**
 * Marca y textos públicos de un negocio. Salen de `businesses`; los límites son los
 * mismos que imponen las columnas (20261222110000_marca_por_negocio.sql) y la base
 * los vuelve a comprobar. Todo es texto plano.
 */
export const BRAND_LIMITS = {
  name: 120, headline: 80, description: 280, cta: 30, terms: 1000,
  privacyResponsible: 160, privacyAddress: 240, privacyEmail: 254,
} as const;

const PLAIN = /^[^<>\p{Cc}]*$/u;
const plain = (max: number, label: string) =>
  z.string().trim().max(max, `${label}: máximo ${max} caracteres.`).regex(PLAIN, `${label}: usa solo texto, sin etiquetas ni signos < >.`);
const optional = (max: number, label: string) => plain(max, label).transform((v) => v || null);

export const businessBrandSchema = z.object({
  name: plain(BRAND_LIMITS.name, "Nombre").min(2, "Nombre: escribe al menos 2 caracteres."),
  headline: optional(BRAND_LIMITS.headline, "Título"),
  description: optional(BRAND_LIMITS.description, "Descripción"),
  cta: optional(BRAND_LIMITS.cta, "Botón"),
  terms: z.string().transform((v) => v.replace(/\r\n/g, "\n").trim())
    .refine((v) => v.length <= BRAND_LIMITS.terms, `Condiciones: máximo ${BRAND_LIMITS.terms} caracteres.`)
    .refine((v) => PLAIN.test(v.replaceAll("\n", "")), "Condiciones: usa solo texto, sin etiquetas ni signos < >.")
    .transform((v) => v || null),
  privacyResponsible: optional(BRAND_LIMITS.privacyResponsible, "Responsable"),
  privacyAddress: optional(BRAND_LIMITS.privacyAddress, "Domicilio"),
  privacyEmail: z.string().trim().toLowerCase().max(BRAND_LIMITS.privacyEmail, "Correo de privacidad: demasiado largo.")
    .refine((v) => v === "" || z.email().safeParse(v).success, "Correo de privacidad: escribe un correo válido.")
    .transform((v) => v || null),
});
export type BusinessBrand = z.infer<typeof businessBrandSchema>;
export const businessPrivacySchema = businessBrandSchema.pick({ privacyResponsible: true, privacyAddress: true, privacyEmail: true });

export type BusinessProfile = {
  theme: CardTheme;
  brand: Omit<BusinessBrand, "name">;
  enrollmentOpen: boolean;
  program: ProgramState;
  /** Falso cuando este entorno no tiene base de datos: no se sabe si el negocio existe. */
  configured: boolean;
};

export const EMPTY_BRAND: BusinessProfile["brand"] = {
  headline: null, description: null, cta: null, terms: null, privacyResponsible: null, privacyAddress: null, privacyEmail: null,
};

/** Vista neutra cuando no hay base de datos conectada; nunca suplanta a un negocio. */
export const UNCONFIGURED_PROFILE: BusinessProfile = {
  theme: DEFAULT_CARD_THEME, brand: EMPTY_BRAND, enrollmentOpen: false, program: "open", configured: false,
};

/** Textos que ve el cliente: los del negocio o, si no los escribió, unos genéricos. */
export function publicTexts(businessName: string, brand: Pick<BusinessProfile["brand"], "headline" | "description" | "cta">) {
  return {
    headline: brand.headline || `Tus visitas a ${businessName} cuentan.`,
    description: brand.description || "Guarda tu tarjeta digital, muestra tu código al pagar y consulta tus sellos y recompensas en un solo lugar.",
    cta: brand.cta || "Entrar o crear mi tarjeta",
  };
}

/** Datos del responsable que faltan para poder publicar el aviso de privacidad. */
export function missingPrivacyData(brand: Pick<BusinessProfile["brand"], "privacyResponsible" | "privacyAddress" | "privacyEmail">): string[] {
  return [
    brand.privacyResponsible ? null : "nombre o razón social del responsable",
    brand.privacyAddress ? null : "domicilio",
    brand.privacyEmail ? null : "correo para ejercer tus derechos",
  ].filter((v): v is string => v !== null);
}
