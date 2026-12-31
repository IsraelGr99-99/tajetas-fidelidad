import { billingDeps } from "@/lib/billing/deps";
import { reconcile } from "@/lib/billing/reconcile";
import { logBilling } from "@/lib/billing/stripe";
import { cronReply, rejectCron } from "@/lib/security/cron";

/**
 * Conciliación diaria (ADR-044). La llama el programador de tareas del hosting con su propio secreto:
 * `Authorization: Bearer <BILLING_CRON_SECRET>`. Cada llamada atiende un lote; `remaining` dice si falta más.
 */
export async function POST(request: Request) {
  const rejected = rejectCron(request, process.env.BILLING_CRON_SECRET);
  if (rejected) return rejected;
  const deps = billingDeps();
  if (!deps) return cronReply({ ok: false, code: "not_configured" }, 503);
  try {
    const result = await reconcile(deps);
    return cronReply(result, result.ok ? 200 : 500);
  } catch {
    logBilling("reconcile", { code: "db_unavailable" });
    return cronReply({ ok: false, code: "db_unavailable" }, 500);
  }
}
