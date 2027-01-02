import { cronReply, rejectCron } from "@/lib/security/cron";
import { pushAppleDue } from "@/lib/wallet/apple";
import { syncStalePasses } from "@/lib/wallet/sync";

/**
 * Pone al día los pases de Google Wallet (ADR-048) y los avisos de Apple Wallet (ADR-053) que quedaron atrasados. La llama el
 * programador de tareas del hosting con WALLET_CRON_SECRET, distinto del secreto del cobro. Cada llamada atiende un lote;
 * `remaining` dice si falta más. Google y Apple van por separado: que uno falle no detiene al otro.
 */
export async function POST(request: Request) {
  const rejected = rejectCron(request, process.env.WALLET_CRON_SECRET);
  if (rejected) return rejected;
  const [google, apple] = await Promise.allSettled([syncStalePasses(), pushAppleDue()]);
  if (google.status === "rejected" || apple.status === "rejected") return cronReply({ ok: false, code: "db_unavailable" }, 500);
  if (!google.value && !apple.value) return cronReply({ ok: false, code: "not_configured" }, 503);
  const ok = (google.value?.ok ?? true) && (apple.value?.ok ?? true);
  return cronReply({ ...google.value, ...(apple.value ? { apple: apple.value } : {}), ok }, ok ? 200 : 500);
}
