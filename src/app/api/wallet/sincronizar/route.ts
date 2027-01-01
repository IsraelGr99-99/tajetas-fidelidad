import { cronReply, rejectCron } from "@/lib/security/cron";
import { syncStalePasses } from "@/lib/wallet/sync";

/**
 * Pone al día los pases de Google Wallet que quedaron atrasados (ADR-048). La llama el programador de tareas del
 * hosting con WALLET_CRON_SECRET, distinto del secreto del cobro. Cada llamada atiende un lote; `remaining` dice si falta más.
 */
export async function POST(request: Request) {
  const rejected = rejectCron(request, process.env.WALLET_CRON_SECRET);
  if (rejected) return rejected;
  try {
    const run = await syncStalePasses();
    return run ? cronReply(run, run.ok ? 200 : 500) : cronReply({ ok: false, code: "not_configured" }, 503);
  } catch {
    return cronReply({ ok: false, code: "db_unavailable" }, 500);
  }
}
