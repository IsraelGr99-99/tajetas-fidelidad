import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";

const digest = (value: string) => createHash("sha256").update(value).digest();
export const cronReply = (body: object, status: number) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

/** Tareas programadas: cada una con su propio secreto en `Authorization: Bearer …`. Devuelve el rechazo, o null si puede pasar. */
export function rejectCron(request: Request, expected: string | undefined): Response | null {
  const secret = expected?.trim() ?? "";
  if (secret.length < 32) return cronReply({ ok: false, code: "not_configured" }, 503);
  const given = request.headers.get("authorization")?.match(/^Bearer (.+)$/)?.[1] ?? "";
  return timingSafeEqual(digest(given), digest(secret)) ? null : cronReply({ ok: false, code: "unauthorized" }, 401);
}
