import { createHash, timingSafeEqual } from "node:crypto";
import { billingDeps } from "@/lib/billing/deps";
import { reconcile } from "@/lib/billing/reconcile";
import { logBilling } from "@/lib/billing/stripe";

/**
 * Conciliación diaria (ADR-044). La llama el programador de tareas del hosting con su propio secreto:
 * `Authorization: Bearer <BILLING_CRON_SECRET>`. Cada llamada atiende un lote; `remaining` dice si falta más.
 */
const digest = (value: string) => createHash("sha256").update(value).digest();
const reply = (body: object, status: number) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(request: Request) {
  const secret = process.env.BILLING_CRON_SECRET?.trim() ?? "";
  if (secret.length < 32) return reply({ ok: false, code: "not_configured" }, 503);
  const given = request.headers.get("authorization")?.match(/^Bearer (.+)$/)?.[1] ?? "";
  if (!timingSafeEqual(digest(given), digest(secret))) return reply({ ok: false, code: "unauthorized" }, 401);
  const deps = billingDeps();
  if (!deps) return reply({ ok: false, code: "not_configured" }, 503);
  try {
    const result = await reconcile(deps);
    return reply(result, result.ok ? 200 : 500);
  } catch {
    logBilling("reconcile", { code: "db_unavailable" });
    return reply({ ok: false, code: "db_unavailable" }, 500);
  }
}
