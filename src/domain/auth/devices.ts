import { z } from "zod";

/** Dispositivos de verificación en dos pasos (ADR-045). En Supabase cada uno es un factor TOTP. */
export const PLATFORM_CONTACT = "https://iautomexa.com/contacto/";
export const MAX_DEVICES = 5;

export type Device = { id: string; name: string; addedAt: string };

/** Los primeros factores se llamaban «Loyalty 2026-10-24»: no dice de qué teléfono se trata. */
export function deviceName(friendlyName: string | null | undefined): string {
  const name = friendlyName?.trim();
  return !name || /^Loyalty \d{4}-\d{2}-\d{2}$/.test(name) ? "Tu app de verificación" : name;
}

export const deviceNameSchema = z.string().trim().min(2, "Escribe un nombre para reconocerlo, por ejemplo Tableta del local.")
  .max(40, "Máximo 40 caracteres.").regex(/^[^<>\p{Cc}]*$/u, "Usa solo texto, sin los signos < y >.");

/** Deja solo los números; nulo si no son seis. */
export function sixDigits(value: unknown): string | null {
  const code = typeof value === "string" ? value.replace(/\D/g, "") : "";
  return code.length === 6 ? code : null;
}

export type CodeResult = "ok" | "wrong_code" | "rate_limited" | "session_ended" | "no_device" | "unavailable";

export const CODE_ERRORS: Record<Exclude<CodeResult, "ok">, string> = {
  wrong_code: "El código no es correcto o ya cambió. Intenta con el siguiente y revisa que la hora de tu teléfono sea automática.",
  rate_limited: "Hubo demasiados intentos. Espera un minuto y vuelve a intentarlo.",
  session_ended: "Tu sesión se cerró. Entra de nuevo con tu correo.",
  no_device: "Tu cuenta no tiene un dispositivo registrado. Actualiza la página.",
  unavailable: "No pudimos comprobar el código. Revisa tu conexión e intenta de nuevo.",
};

type AuthFailure = { code?: string; status?: number; name?: string } | null;

export function codeResult(error: AuthFailure): CodeResult {
  if (!error) return "ok";
  if (error.status === 429 || error.code?.startsWith("over_")) return "rate_limited";
  if (error.code === "mfa_verification_failed" || error.code === "mfa_verification_rejected") return "wrong_code";
  if (error.name === "AuthSessionMissingError" || ["session_not_found", "session_expired", "bad_jwt", "no_authorization", "user_not_found", "refresh_token_not_found"].includes(error.code ?? "")) return "session_ended";
  return "unavailable";
}

type MfaApi = {
  auth: { mfa: {
    listFactors(): Promise<{ data: { totp: { id: string }[] } | null; error: AuthFailure }>;
    challengeAndVerify(params: { factorId: string; code: string }): Promise<{ error: AuthFailure }>;
  } };
};

/** El código puede venir de cualquiera de sus dispositivos: se prueba con cada uno hasta que alguno lo acepte. */
export async function verifyAnyDevice(supabase: MfaApi, code: string, exceptId?: string): Promise<CodeResult> {
  const { data, error } = await supabase.auth.mfa.listFactors();
  if (error) return codeResult(error);
  const devices = (data?.totp ?? []).filter((factor) => factor.id !== exceptId);
  if (!devices.length) return "no_device";
  for (const { id } of devices) {
    const result = codeResult((await supabase.auth.mfa.challengeAndVerify({ factorId: id, code })).error);
    if (result !== "wrong_code") return result;
  }
  return "wrong_code";
}
