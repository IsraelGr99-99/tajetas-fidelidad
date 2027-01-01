import "server-only";
import { z } from "zod";
import { readBillingSetup } from "@/domain/billing/config";
import { noticeAudience, readNoticesSetup } from "@/domain/notices/config";
import { buildTrialEmail, trialNoticeSchema } from "@/domain/notices/trial-email";
import { createNoticesDb } from "./db";
import { createResendSender } from "./email";

/** Solo conteos: nada de correos ni nombres, porque esta respuesta queda en la bitácora del hosting. */
export type NoticesRun = { ok: boolean; sent: number; failed: number; retry: number; skipped: number; blocked: boolean; remaining: number };

const dueSchema = z.object({ ok: z.literal(true), total: z.number(), items: z.array(z.object({ business_id: z.string(), user_id: z.string() })) });
const claimSchema = trialNoticeSchema.extend({ id: z.string(), token: z.string(), email: z.string() });
/** Tres fallos seguidos: el proveedor está caído o rechaza todo; insistir solo gasta intentos. */
const GIVE_UP_AFTER = 3;

/**
 * Manda los avisos de fin de prueba que tocan ahora (ADR-050), de uno en uno. Null = sin configurar, o con el cobro apagado. Lanza si la base no responde.
 * Cada aviso se aparta y se vuelve a comprobar en la base justo antes de enviarse; dos tareas a la vez no lo repiten.
 */
export async function sendTrialNotices(limit = 50, budgetMs = 60_000): Promise<NoticesRun | null> {
  const setup = readNoticesSetup(process.env);
  const db = setup.status === "ready" ? createNoticesDb() : null;
  if (setup.status !== "ready" || !db) return null;
  const { config } = setup;
  const audience = noticeAudience(config, readBillingSetup(process.env));
  if (audience?.length === 0) return null;
  const send = createResendSender(config);
  const until = Date.now() + budgetMs;
  const due = dueSchema.parse(await db("trial_notices_due", { p_limit: limit, p_slugs: audience }));
  const run = { sent: 0, failed: 0, retry: 0, skipped: 0, blocked: false };
  let inARow = 0;
  for (const item of due.items) {
    if (run.blocked || inARow >= GIVE_UP_AFTER || Date.now() >= until) break;
    const claim = await db("trial_notice_begin", { p_business_id: item.business_id, p_user_id: item.user_id });
    if (!claim.ok) {
      run[claim.code === "gave_up" ? "failed" : "skipped"]++;
      continue;
    }
    const { id, token, email, ...notice } = claimSchema.parse(claim);
    const result = await send({ key: `aviso-prueba/${id}`, to: email, ...buildTrialEmail(notice, config.appUrl) });
    const done = await db("trial_notice_finish", result.status === "sent" ? { p_id: id, p_token: token, p_outcome: "sent" }
      : { p_id: id, p_token: token, p_outcome: result.status, p_error: result.code, p_certain: result.certain, p_wait_seconds: result.waitSeconds });
    if (result.status === "sent") run.sent++;
    else if (result.status === "blocked") run.blocked = true;
    else run[done.status === "failed" ? "failed" : "retry"]++;
    inARow = result.status === "sent" ? 0 : inARow + 1;
  }
  const attended = run.sent + run.failed + run.skipped;
  return { ok: run.failed + run.retry === 0 && !run.blocked, ...run, remaining: Math.max(0, due.total - attended) };
}
