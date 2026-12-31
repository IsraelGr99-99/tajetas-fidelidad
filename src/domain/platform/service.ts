import { z } from "zod";
import type { BillingSetup } from "@/domain/billing/config";

/**
 * Estado del servicio (ADR-047). Recibe solo respuestas de sí o no: el valor de una llave nunca llega aquí.
 * Lo que la app no puede comprobar se dice así, en vez de suponerlo.
 */
export type ServiceFacts = {
  billing: { status: "ready"; mode: "test" | "live"; simulated: boolean } | { status: "off"; reason: "missing" | "live_not_authorized" } | { status: "invalid" };
  reconcileTask: boolean; captchaSiteKey: boolean; captchaRequired: boolean; googleWallet: "off" | "incomplete" | "demo" | "public"; walletTask: boolean; serverKey: boolean;
};
export type ServiceRow = { id: string; name: string; tone: "ok" | "warn" | "neutral"; status: string; detail: string };

/** De la configuración completa se queda solo con lo que se puede mostrar. */
export const billingFacts = (setup: BillingSetup): ServiceFacts["billing"] =>
  setup.status === "ready" ? { status: "ready", mode: setup.config.mode, simulated: setup.config.simulator !== null } : setup.status === "off" ? setup : { status: "invalid" };

export function serviceRows(f: ServiceFacts): ServiceRow[] {
  const b = f.billing;
  const billing: Pick<ServiceRow, "tone" | "status" | "detail"> =
    b.status === "ready" ? b.mode === "live" ? { tone: "ok", status: "Sí, cobros reales", detail: "Los dueños pueden contratar y pagar con su tarjeta." }
      : { tone: "warn", status: b.simulated ? "Sí, simulado" : "Sí, modo de prueba", detail: "Nadie paga de verdad: solo sirven las tarjetas de prueba." }
    : b.status === "off" && b.reason === "live_not_authorized" ? { tone: "warn", status: "Falta autorizarlo", detail: "Hay llaves reales, pero falta la autorización escrita para cobrar. Los pasos están en docs/cobros.md." }
    : b.status === "off" ? { tone: "neutral", status: "No", detail: "Los dueños ven «Aún no disponible». Los pasos están en docs/cobros.md." }
    : { tone: "warn", status: "Mal configurado", detail: "Hay un dato del cobro que no es válido. Revisa docs/cobros.md." };
  return [
    { id: "cobro", name: "Cobro con Stripe", ...billing },
    f.reconcileTask
      ? { id: "conciliacion", name: "Permiso para la conciliación diaria", tone: "ok", status: "Sí", detail: "La tarea del hosting puede pedir la revisión de cobros. Más abajo ves cuándo corrió." }
      : { id: "conciliacion", name: "Permiso para la conciliación diaria", tone: b.status === "ready" ? "warn" : "neutral", status: "No", detail: "Sin él, nadie corrige un aviso de Stripe que se pierda. Se configura en el hosting." },
    { id: "correo", name: "Correo con códigos de acceso", tone: "neutral", status: "No se puede comprobar", detail: "Los envía Supabase, no esta aplicación. Para comprobarlo, pide un código en la página de entrada y revisa que llegue." },
    f.captchaSiteKey
      ? { id: "captcha", name: "CAPTCHA (Turnstile)", tone: "ok", status: "Sí, en la página", detail: "Falta confirmar a mano que también esté activado en Supabase: es quien de verdad detiene los abusos." }
      : { id: "captcha", name: "CAPTCHA (Turnstile)", tone: "warn", status: "No", detail: `Cualquier programa puede pedir códigos de acceso en serie.${f.captchaRequired ? "" : " Además, el servidor no lo está exigiendo."}` },
    f.googleWallet === "off" ? { id: "google-wallet", name: "Google Wallet", tone: "neutral", status: "No", detail: "Los clientes usan su tarjeta desde el navegador. Los pasos están en docs/google-wallet.md." }
      : f.googleWallet === "incomplete" ? { id: "google-wallet", name: "Google Wallet", tone: "warn", status: "Mal configurado", detail: "Falta un dato o no es válido, así que está apagado. Los sellos no se afectan. Revisa docs/google-wallet.md." }
      : f.googleWallet === "demo" ? { id: "google-wallet", name: "Google Wallet", tone: "warn", status: "Sí, en demostración", detail: "Solo pueden guardarla las cuentas de prueba que registres con Google." }
      : { id: "google-wallet", name: "Google Wallet", tone: "ok", status: "Sí, para todos", detail: "Los clientes pueden guardar su tarjeta en Google Wallet." },
    ...(f.googleWallet === "demo" || f.googleWallet === "public" ? [f.walletTask
      ? { id: "wallet-tarea", name: "Permiso para actualizar Google Wallet", tone: "ok" as const, status: "Sí", detail: "La tarea del hosting puede poner al día las tarjetas guardadas que se atrasen." }
      : { id: "wallet-tarea", name: "Permiso para actualizar Google Wallet", tone: "warn" as const, status: "No", detail: "Sin él, una tarjeta guardada que se atrase no se corrige sola. Los pasos están en docs/google-wallet.md." }] : []),
    f.serverKey
      ? { id: "llave", name: "Llave del servidor", tone: "ok", status: "Sí", detail: "Permite subir logotipos, recuperar accesos y registrar cobros." }
      : { id: "llave", name: "Llave del servidor", tone: "warn", status: "No", detail: "Sin ella no se pueden subir logotipos, recuperar accesos ni registrar cobros." },
  ];
}

export const serviceStatusSchema = z.object({
  ok: z.literal(true), last_started_at: z.string().nullable(), last_finished_at: z.string().nullable(), last_error: z.string().nullable(),
  failed_events: z.array(z.object({ type: z.string(), status: z.enum(["pending", "failed"]), at: z.string(), attempts: z.number().int(), business_id: z.uuid().nullable(), business_name: z.string().nullable() })),
});
