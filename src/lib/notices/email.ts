import "server-only";
import { z } from "zod";
import type { NoticesConfig } from "@/domain/notices/config";

/** Un correo de la plataforma. `key` identifica el envío: repetirlo con la misma llave no lo manda dos veces. */
export type EmailMessage = { key: string; to: string; subject: string; text: string; html: string };
/**
 * - `rejected`: este correo no va a salir nunca. - `retry`: falla pasajera. - `blocked`: el servicio no acepta nada por ahora
 *   (llave, dominio o cuota); no tiene caso seguir con los demás.
 * `certain`: consta que no se envió. `code` es corto y nunca lleva la dirección ni el mensaje del proveedor.
 */
export type SendResult = { status: "sent" } | { status: "rejected" | "retry" | "blocked"; code: string; certain: boolean; waitSeconds: number };
/** Lo único que hay que escribir para cambiar de proveedor. Nunca lanza. */
export type EmailSender = (message: EmailMessage) => Promise<SendResult>;

const TIMEOUT_MS = 10_000;
const errorSchema = z.object({ name: z.string().regex(/^[a-z_]{1,50}$/), message: z.string().catch("") });

/**
 * API de Resend con `fetch`. Documentación consultada el 01/01/2027: envío (https://resend.com/docs/api-reference/emails/send-email),
 * errores (https://resend.com/docs/api-reference/errors) e idempotencia (https://resend.com/docs/dashboard/emails/idempotency-keys).
 */
export function createResendSender(config: NoticesConfig, timeoutMs = TIMEOUT_MS): EmailSender {
  return async ({ key, to, subject, text, html }) => {
    let res: Response;
    let body: unknown;
    try {
      res = await fetch(`${config.apiUrl}/emails`, {
        method: "POST", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(timeoutMs),
        // Resend rechaza las peticiones sin User-Agent.
        headers: { Authorization: `Bearer ${config.apiKey}`, "Content-Type": "application/json", "User-Agent": "loyalty-avisos/1.0", "Idempotency-Key": key },
        body: JSON.stringify({ from: config.from, to: [to], subject, text, html, ...(config.replyTo ? { reply_to: config.replyTo } : {}) }),
      });
      if (res.ok) {
        // Aceptado: el cuerpo solo trae un identificador que no usamos.
        await res.body?.cancel().catch(() => undefined);
        return { status: "sent" };
      }
      body = await res.json().catch(() => null);
    } catch (e) {
      // Sin respuesta no se sabe si salió: se repite con la misma llave.
      return { status: "retry", code: e instanceof Error && e.name === "TimeoutError" ? "timeout" : "network", certain: false, waitSeconds: 0 };
    }
    return classify(res, body);
  };
}

function classify(res: Response, body: unknown): SendResult {
  const parsed = errorSchema.safeParse(body);
  const name = parsed.success ? parsed.data.name : "";
  const code = name ? `${name}_${res.status}` : `http_${res.status}`;
  const wait = Number(res.headers.get("retry-after"));
  const no = (status: "rejected" | "retry" | "blocked", certain = true): SendResult => ({ status, code, certain, waitSeconds: Number.isFinite(wait) ? Math.min(Math.max(Math.ceil(wait), 0), 86_400) : 0 });
  if (name === "daily_quota_exceeded" || name === "monthly_quota_exceeded") return no("blocked");
  if (res.status === 429) return no("retry");
  // Un 5xx pudo ocurrir después de aceptarlo; un 409 «en curso» es otro envío con la misma llave.
  if (res.status >= 500 || res.status === 408 || name === "concurrent_idempotent_requests") return no("retry", false);
  // La llave ya se usó con otro texto (cambió el nombre o el correo entre intentos): el primero pudo salir. No se manda otro.
  if (res.status === 409) return no("rejected", false);
  if (res.status === 400 || res.status === 422) return parsed.success && /api key/i.test(parsed.data.message) ? no("blocked") : no("rejected");
  return no("blocked");
}
