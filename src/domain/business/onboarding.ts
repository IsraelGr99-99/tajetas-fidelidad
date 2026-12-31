import { z } from "zod";
import { createBusinessSchema } from "@/domain/platform/business";
import { rpcErrorMessage } from "@/domain/loyalty/messages";

export const SIGNUP_PATH = "/registro";

/**
 * Versiones que acepta quien registra un negocio. Son BORRADOR: al sustituir los textos por los
 * definitivos, cambiar la fecha y quitar el sufijo. La base guarda la versión aceptada y la fecha.
 */
export const TERMS_VERSION = "2026-12-31-borrador";
export const PLATFORM_PRIVACY_VERSION = "2026-12-31-borrador";

/** Mismos límites que el alta del panel; el correo sale de la sesión verificada, no del formulario. */
export const signupSchema = createBusinessSchema.omit({ ownerEmail: true }).extend({
  terms: z.literal("on", "Para continuar, acepta los términos y el aviso de privacidad."),
});

export function toBusinessSlug(name: string): string {
  return name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60).replace(/-$/, "");
}

const SIGNUP_ERRORS: Record<string, string> = {
  signup_closed: "El registro de negocios se cerró. No se creó nada; vuelve a intentarlo más adelante.",
  email_unverified: "Confirma tu correo con el código antes de continuar.",
  mfa_required: "Confirma tu verificación en dos pasos y vuelve a intentarlo.",
  owner_is_platform_admin: "Esta cuenta administra la plataforma, así que no puede ser dueña de un negocio. Usa otro correo.",
  trial_used: "Ya usaste tu prueba. Cada persona puede registrar un solo negocio; entra a tu consola para continuar.",
};

export function signupErrorMessage(code: unknown): string {
  return (typeof code === "string" && SIGNUP_ERRORS[code]) || rpcErrorMessage(code);
}
