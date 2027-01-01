import { sendTrialNotices } from "@/lib/notices/send";
import { cronReply, rejectCron } from "@/lib/security/cron";

/**
 * Avisos por correo del fin de la prueba (ADR-050). La llama el programador de tareas del hosting con NOTICES_CRON_SECRET,
 * distinto de los demás. Cada llamada atiende un lote; `remaining` dice si falta más.
 */
export async function POST(request: Request) {
  const rejected = rejectCron(request, process.env.NOTICES_CRON_SECRET);
  if (rejected) return rejected;
  try {
    const run = await sendTrialNotices();
    return run ? cronReply(run, run.ok ? 200 : 500) : cronReply({ ok: false, code: "not_configured" }, 503);
  } catch {
    return cronReply({ ok: false, code: "db_unavailable" }, 500);
  }
}
