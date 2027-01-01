import { z } from "zod";
import type { BillingSetup } from "@/domain/billing/config";
import { formatDate, formatDateTime } from "@/lib/format";

/**
 * Estado del servicio (ADR-047). Recibe solo respuestas de sí o no: el valor de una llave nunca llega aquí.
 * Lo que la app no puede comprobar se dice así, en vez de suponerlo.
 */
export type ServiceFacts = {
  billing: { status: "ready"; mode: "test" | "live"; simulated: boolean } | { status: "off"; reason: "missing" | "live_not_authorized" } | { status: "invalid" };
  reconcileTask: boolean; captchaSiteKey: boolean; captchaRequired: boolean; googleWallet: "off" | "incomplete" | "demo" | "public"; appleWallet: AppleWalletFacts; walletTask: boolean; serverKey: boolean;
  trialEmails: "off" | "incomplete" | "simulated" | "limited" | "ready"; noticesTask: boolean;
};
/** `problem` nombra la variable que hay que revisar, nunca su valor. */
export type AppleWalletFacts = { status: "off" } | { status: "incomplete"; problem: string } | { status: "ready"; simulated: boolean; limited: boolean; validFrom: number; validTo: number };
export type ServiceRow = { id: string; name: string; tone: "ok" | "warn" | "neutral"; status: string; detail: string };

/** Lo que dice la base de los envíos. Null = no se pudo consultar. */
export const trialNoticesStatusSchema = z.object({ ok: z.literal(true), failed: z.number().int(), pending: z.number().int(), last_sent_at: z.string().nullable() });
export type TrialNoticesStatus = z.infer<typeof trialNoticesStatusSchema>;

/** De la configuración completa se queda solo con lo que se puede mostrar. */
export const billingFacts = (setup: BillingSetup): ServiceFacts["billing"] =>
  setup.status === "ready" ? { status: "ready", mode: setup.config.mode, simulated: setup.config.simulator !== null } : setup.status === "off" ? setup : { status: "invalid" };

/** Renovar el certificado toma días si falta un acceso: se avisa con margen. */
export const APPLE_WARN_DAYS = 45;
const DAY = 86_400_000;

function appleWalletRow(a: AppleWalletFacts, now: number): ServiceRow {
  const row = (tone: ServiceRow["tone"], status: string, detail: string): ServiceRow => ({ id: "apple-wallet", name: "Apple Wallet", tone, status, detail });
  if (a.status === "off") return row("neutral", "No", "En iPhone, los clientes usan su tarjeta desde el navegador. Los pasos están en docs/apple-wallet.md.");
  if (a.status === "incomplete") return row("warn", "Mal configurado", `Está apagado; los sellos no se afectan. ${a.problem} Revisa docs/apple-wallet.md.`);
  const date = formatDate(new Date(a.validTo).toISOString());
  if (now >= a.validTo) return row("warn", "Certificado vencido", `Venció el ${date}. Las tarjetas guardadas siguen visibles, pero ya no se actualizan ni se pueden agregar nuevas. Renuévalo con docs/apple-wallet.md.`);
  if (now < a.validFrom) return row("warn", "Certificado aún no válido", "Su fecha de inicio todavía no llega. Revisa también el reloj del servidor.");
  const days = Math.ceil((a.validTo - now) / DAY);
  if (days <= APPLE_WARN_DAYS) return row("warn", `Vence en ${days} ${days === 1 ? "día" : "días"}`, `El certificado vence el ${date}. Al vencer, las tarjetas guardadas dejan de actualizarse. Renuévalo con docs/apple-wallet.md.`);
  if (a.simulated) return row("warn", "Sí, simulado", "Ningún aviso llega a Apple. Solo sirve para pruebas en este equipo.");
  if (a.limited) return row("warn", "Sí, solo de prueba", `Solo lo ofrecen los negocios anotados para probar. El certificado vence el ${date}.`);
  return row("ok", "Sí, para todos", `Los clientes pueden agregar su tarjeta a Apple Wallet. El certificado vence el ${date}.`);
}

function trialEmailsRow(f: ServiceFacts, s: TrialNoticesStatus | null): ServiceRow {
  const row = (tone: ServiceRow["tone"], status: string, detail: string): ServiceRow => ({ id: "avisos-prueba", name: "Avisos del fin de la prueba", tone, status, detail });
  if (f.trialEmails === "off") return row("neutral", "No", "Los dueños solo ven dentro de la aplicación que su prueba está por terminar. Los pasos están en docs/despliegue.md.");
  if (f.trialEmails === "incomplete") return row("warn", "Mal configurado", "Falta un dato o no es válido, así que no sale ningún correo. Revisa docs/despliegue.md.");
  if (!f.serverKey) return row("warn", "Falta la llave del servidor", "Sin ella no se puede saber a quién avisar.");
  if (f.billing.status !== "ready") return row("warn", "Esperando al cobro", "El correo está listo, pero no sale ninguno mientras los dueños no puedan contratar: el botón los llevaría a una página que dice «Aún no disponible».");
  if (!f.noticesTask) return row("warn", "Falta la tarea", "El correo está listo, pero el hosting no tiene permiso para pedir el envío. Los pasos están en docs/despliegue.md.");
  if (!s) return row("warn", "No se pudo consultar", "Están configurados, pero no se pudo revisar si hubo fallos. Actualiza la página en un momento.");
  const last = s.last_sent_at ? `El último salió el ${formatDateTime(s.last_sent_at)}.` : "Todavía no ha salido ninguno.";
  if (s.failed + s.pending > 0) {
    const parts = [s.failed > 0 && `${s.failed} no ${s.failed === 1 ? "salió" : "salieron"} y no se ${s.failed === 1 ? "repetirá" : "repetirán"}`, s.pending > 0 && `${s.pending} ${s.pending === 1 ? "quedó pendiente" : "quedaron pendientes"}`].filter(Boolean);
    return row("warn", "Con fallos recientes", `En los últimos 7 días: ${parts.join("; ")}. ${last} Revisa la llave, el dominio y la cuota en el servicio de correo.`);
  }
  if (f.trialEmails === "simulated") return row("warn", "Sí, simulado", `Ningún correo sale de verdad. ${last}`);
  if (f.trialEmails === "limited") return row("warn", "Sí, solo de prueba", `Solo los reciben los negocios anotados para probar. ${last}`);
  return row("ok", "Sí", `Sin fallos en los últimos 7 días. ${last}`);
}

export function serviceRows(f: ServiceFacts, notices: TrialNoticesStatus | null = null, now = Date.now()): ServiceRow[] {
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
    trialEmailsRow(f, notices),
    f.captchaSiteKey
      ? { id: "captcha", name: "CAPTCHA (Turnstile)", tone: "ok", status: "Sí, en la página", detail: "Falta confirmar a mano que también esté activado en Supabase: es quien de verdad detiene los abusos." }
      : { id: "captcha", name: "CAPTCHA (Turnstile)", tone: "warn", status: "No", detail: `Cualquier programa puede pedir códigos de acceso en serie.${f.captchaRequired ? "" : " Además, el servidor no lo está exigiendo."}` },
    f.googleWallet === "off" ? { id: "google-wallet", name: "Google Wallet", tone: "neutral", status: "No", detail: "Los clientes usan su tarjeta desde el navegador. Los pasos están en docs/google-wallet.md." }
      : f.googleWallet === "incomplete" ? { id: "google-wallet", name: "Google Wallet", tone: "warn", status: "Mal configurado", detail: "Falta un dato o no es válido, así que está apagado. Los sellos no se afectan. Revisa docs/google-wallet.md." }
      : f.googleWallet === "demo" ? { id: "google-wallet", name: "Google Wallet", tone: "warn", status: "Sí, en demostración", detail: "Solo pueden guardarla las cuentas de prueba que registres con Google." }
      : { id: "google-wallet", name: "Google Wallet", tone: "ok", status: "Sí, para todos", detail: "Los clientes pueden guardar su tarjeta en Google Wallet." },
    appleWalletRow(f.appleWallet, now),
    ...(f.googleWallet === "demo" || f.googleWallet === "public" || f.appleWallet.status === "ready" ? [f.walletTask
      ? { id: "wallet-tarea", name: "Permiso para actualizar las tarjetas en Wallet", tone: "ok" as const, status: "Sí", detail: "La tarea del hosting puede poner al día las tarjetas guardadas que se atrasen." }
      : { id: "wallet-tarea", name: "Permiso para actualizar las tarjetas en Wallet", tone: "warn" as const, status: "No", detail: "Sin él, una tarjeta guardada que se atrase no se corrige sola. Los pasos están en docs/google-wallet.md." }] : []),
    f.serverKey
      ? { id: "llave", name: "Llave del servidor", tone: "ok", status: "Sí", detail: "Permite subir logotipos, recuperar accesos y registrar cobros." }
      : { id: "llave", name: "Llave del servidor", tone: "warn", status: "No", detail: "Sin ella no se pueden subir logotipos, recuperar accesos ni registrar cobros." },
  ];
}

export const serviceStatusSchema = z.object({
  ok: z.literal(true), last_started_at: z.string().nullable(), last_finished_at: z.string().nullable(), last_error: z.string().nullable(),
  failed_events: z.array(z.object({ type: z.string(), status: z.enum(["pending", "failed"]), at: z.string(), attempts: z.number().int(), business_id: z.uuid().nullable(), business_name: z.string().nullable() })),
});
