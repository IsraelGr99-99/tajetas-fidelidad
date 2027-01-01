import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import type { NoticeRow, NoticesDb } from "@/lib/notices/db";
import { EmailSimulator, emailSimulatorEnv } from "../email/simulator";
import { StripeSimulator, simulatorEnv } from "../stripe/simulator";
import { type Json, TestDb } from "./harness";

/** ADR-050: la ruta real contra PostgreSQL y un Resend simulado. */
vi.mock("server-only", () => ({}));

let db: TestDb;
let sim: EmailSimulator;
let queue: Promise<unknown> = Promise.resolve();
/** PGlite tiene una sola conexión: las llamadas a la base hacen fila; las del correo sí se cruzan. */
function serial<T>(work: () => Promise<T>): Promise<T> {
  const run = queue.then(work);
  queue = run.catch(() => {});
  return run;
}
/** Para colarse entre dos llamadas a la base. */
let before: (fn: string) => Promise<unknown> = async () => undefined;
const call: NoticesDb = async (fn, args) => {
  await before(fn);
  return serial(async () => {
    const names = Object.keys(args);
    const [row] = await db.service<{ r: NoticeRow }>(`select public.${fn}(${names.map((n, i) => `${n} => $${i + 1}`).join(", ")}) as r`, names.map((n) => args[n]));
    return row.r;
  });
};
vi.mock("@/lib/notices/db", () => ({ createNoticesDb: () => call }));
const { sendTrialNotices } = await import("@/lib/notices/send");
const { createResendSender } = await import("@/lib/notices/email");
const { readNoticesSetup } = await import("@/domain/notices/config");
const { POST } = await import("@/app/api/avisos/enviar/route");

const cronSecret = randomUUID() + randomUUID();
// Solo la configuración: estas pruebas no llaman a Stripe.
let billingOn: Record<string, string>;
beforeAll(async () => {
  db = await TestDb.create();
  const stripe = await new StripeSimulator().start();
  billingOn = simulatorEnv(stripe);
  await stripe.stop();
});
afterAll(async () => { await db.close(); });
beforeEach(async () => {
  await db.admin("delete from private.trial_notices");
  await db.admin("update private.subscriptions set status = 'courtesy', suspended_at = null");
  sim = await new EmailSimulator().start();
  for (const [k, v] of Object.entries({ ...billingOn, ...emailSimulatorEnv(sim), NEXT_PUBLIC_APP_URL: "http://localhost:3335", NOTICES_CRON_SECRET: cronSecret })) vi.stubEnv(k, v);
});
afterEach(async () => {
  before = async () => undefined;
  vi.unstubAllEnvs();
  await sim.stop();
});

const IN_3D = "now() + interval '60 hours'";
async function shop(trialEnds = IN_3D, opts: { demo?: boolean; owner?: boolean } = {}) {
  const slug = `e5a-${randomUUID().slice(0, 8)}`;
  const [{ id }] = await db.admin<{ id: string }>("insert into public.businesses (slug, name, is_demo) values ($1, 'Café Sol', $2) returning id", [slug, opts.demo ?? false]);
  await db.setSubscription(id, "trial", { trial_ends_at: trialEnds });
  const user = opts.owner === false ? "" : await person(id);
  return { id, slug, user };
}
async function person(businessId: string, role = "owner", opts: { verified?: boolean; active?: boolean } = {}) {
  const user = await db.createUser({ email: `${role}-${randomUUID().slice(0, 8)}@correo.test`, verified: opts.verified });
  await db.admin("insert into public.staff_members (business_id, user_id, role, display_name, active) values ($1, $2, $3::public.staff_role, 'Persona', $4)", [businessId, user, role, opts.active ?? true]);
  return user;
}
const email = async (user: string) => (await db.admin<{ email: string }>("select email from auth.users where id = $1", [user]))[0].email;
const rows = (businessId: string) => db.admin<Json>("select * from private.trial_notices where business_id = $1 order by created_at", [businessId]);
/** Olvida las esperas entre reintentos. */
const later = () => db.admin("update private.trial_notices set retry_at = null where retry_at is not null");
const moveEnd = (id: string, sql: string) => db.admin(`update private.subscriptions set trial_ends_at = ${sql} where business_id = $1`, [id]);

describe("a quién y cuándo", () => {
  test("cada momento tiene un solo aviso, en horas exactas", async () => {
    const at = async (sql: string) => (await db.admin<{ k: string | null }>(
      `select private.trial_notice_kind(jsonb_populate_record(null::private.subscriptions, jsonb_build_object('business_id', gen_random_uuid(), 'status', 'trial', 'trial_ends_at', '2027-01-15T00:00:00Z', 'cancel_at_period_end', false)), timestamptz '2027-01-15T00:00:00Z' + interval '${sql}') as k`))[0].k;
    expect(await at("-72 hours -1 second")).toBeNull();
    expect(await at("-72 hours")).toBe("three_days");
    expect(await at("-24 hours -1 second")).toBe("three_days");
    expect(await at("-24 hours")).toBe("one_day");
    expect(await at("-1 second")).toBe("one_day");
    expect(await at("0 seconds")).toBe("trial_ended");
    expect(await at("120 hours -1 second")).toBe("trial_ended");
    expect(await at("120 hours")).toBe("redeem_soon");
    expect(await at("168 hours -1 second")).toBe("redeem_soon");
    expect(await at("168 hours")).toBeNull();
    expect(await at("90 days")).toBeNull();
  });

  test("solo personas dueñas activas con correo confirmado, cada una en su propio correo", async () => {
    const a = await shop();
    const second = await person(a.id);
    await person(a.id, "owner", { verified: false });
    await person(a.id, "owner", { active: false });
    await person(a.id, "admin");
    await person(a.id, "barista");
    expect(await sendTrialNotices()).toEqual({ ok: true, sent: 2, failed: 0, retry: 0, skipped: 0, blocked: false, remaining: 0 });
    expect(sim.inbox.map((m) => m.to)).toEqual(expect.arrayContaining([[await email(a.user)], [await email(second)]]));
    expect(sim.inbox).toHaveLength(2);
  });

  test("nada a cortesía, suspendidos, demos, contratados, vencidos ni pruebas con tiempo", async () => {
    const others: [string, Record<string, string>][] = [
      ["courtesy", { trial_ends_at: IN_3D }], ["trial", { trial_ends_at: IN_3D, suspended_at: "now()" }],
      // Contrató y su prueba sigue corriendo.
      ["active", { trial_ends_at: IN_3D, current_period_end: IN_3D }],
      // Su cobro falló: eso lo avisa Stripe.
      ["past_due", { trial_ends_at: "now() - interval '1 day'", past_due_since: "now() - interval '1 day'" }],
      ["canceled", { trial_ends_at: IN_3D, ended_at: "now()" }],
      ["trial", { trial_ends_at: "now() + interval '10 days'" }], ["trial", { trial_ends_at: "now() - interval '8 days'" }], ["trial", { trial_ends_at: "now() - interval '200 days'" }],
    ];
    for (const s of others) await db.setSubscription((await shop()).id, ...s);
    await shop(IN_3D, { demo: true });
    await shop(IN_3D, { owner: false });
    expect(await sendTrialNotices()).toMatchObject({ ok: true, sent: 0, remaining: 0 });
    expect(sim.requests).toBe(0);
  });

  test("al encenderlo o tras una caída larga sale solo el vigente; después, los que siguen", async () => {
    const a = await shop("now() - interval '2 days'");
    await sendTrialNotices();
    expect((await rows(a.id)).map((r) => r.kind)).toEqual(["trial_ended"]);
    expect(sim.inbox).toHaveLength(1);
    await moveEnd(a.id, "trial_ends_at - interval '4 days'");
    await sendTrialNotices();
    await sendTrialNotices();
    expect((await rows(a.id)).map((r) => r.kind)).toEqual(["trial_ended", "redeem_soon"]);
    expect(sim.inbox).toHaveLength(2);
  });

  test("si se extiende la prueba, los avisos de la fecha nueva sí salen", async () => {
    const a = await shop();
    await sendTrialNotices();
    await moveEnd(a.id, "trial_ends_at + interval '7 days'");
    expect(await sendTrialNotices()).toMatchObject({ sent: 0 });
    await moveEnd(a.id, "trial_ends_at - interval '7 days' + interval '1 hour'");
    expect(await sendTrialNotices()).toMatchObject({ sent: 1 });
    expect((await rows(a.id)).map((r) => [r.kind, r.status])).toEqual([["three_days", "sent"], ["three_days", "sent"]]);
  });
});

describe("justo antes de enviar", () => {
  const changes: [string, (a: { id: string; user: string }) => Promise<unknown>][] = [
    ["contrata", (a) => db.setSubscription(a.id, "active", { trial_ends_at: IN_3D, current_period_end: IN_3D })],
    ["pasa a cortesía", (a) => db.setSubscription(a.id, "courtesy")],
    ["la suspenden", (a) => db.admin("update private.subscriptions set suspended_at = now() where business_id = $1", [a.id])],
    ["extienden su prueba", (a) => moveEnd(a.id, "now() + interval '20 days'")],
    ["deja de ser dueña", (a) => db.admin("update public.staff_members set active = false where user_id = $1", [a.user])],
  ];
  test.each(changes)("%s entre la lista y el envío: no sale nada", async (_, change) => {
    const a = await shop();
    before = async (fn) => { if (fn === "trial_notice_begin") await serial(() => change(a)); };
    expect(await sendTrialNotices()).toMatchObject({ ok: true, sent: 0, skipped: 1 });
    expect(sim.requests).toBe(0);
    expect(await rows(a.id)).toEqual([]);
  });
});

describe("sin repetir", () => {
  test("cinco rondas de cuatro tareas a la vez: un correo por aviso", async () => {
    for (let round = 0; round < 5; round++) {
      const shops = [await shop(), await shop("now() + interval '5 hours'"), await shop("now() - interval '1 hour'")];
      const sent = (await Promise.all(Array.from({ length: 4 }, () => sendTrialNotices()))).reduce((n, r) => n + r!.sent, 0);
      expect(sent).toBe(3);
      for (const s of shops) expect(await rows(s.id)).toMatchObject([{ status: "sent", attempts: 1 }]);
    }
    expect(sim.inbox).toHaveLength(15);
    expect(sim.requests).toBe(15);
  });

  test("se corta la conexión después de aceptarlo: el reintento no manda otro", async () => {
    const a = await shop();
    sim.faults = [{ times: 1, lost: true }];
    expect(await sendTrialNotices()).toMatchObject({ ok: false, sent: 0, retry: 1 });
    expect(await rows(a.id)).toMatchObject([{ status: "pending", last_error: "network" }]);
    expect(await sendTrialNotices()).toMatchObject({ sent: 0 }); // todavía en espera
    await later();
    expect(await sendTrialNotices()).toMatchObject({ ok: true, sent: 1 });
    expect([sim.requests, sim.inbox.length]).toEqual([2, 1]);
    expect(await rows(a.id)).toMatchObject([{ status: "sent", last_error: null }]);
  });

  test("el servidor murió a medio envío: otro lo retoma al caducar el apartado, con la misma llave", async () => {
    const a = await shop();
    const first = await call("trial_notice_begin", { p_business_id: a.id, p_user_id: a.user });
    expect(await call("trial_notice_begin", { p_business_id: a.id, p_user_id: a.user })).toMatchObject({ code: "busy" });
    await db.admin("update private.trial_notices set lease_until = now() - interval '1 second' where business_id = $1", [a.id]);
    expect(await sendTrialNotices()).toMatchObject({ sent: 1 });
    expect(sim.inbox[0].key).toBe(`aviso-prueba/${first.id}`);
    // El primero despierta tarde: su fallo ya no cambia nada.
    expect(await call("trial_notice_finish", { p_id: first.id, p_token: first.token, p_outcome: "retry", p_error: "timeout" })).toMatchObject({ ok: false, code: "lease_lost" });
    expect(await rows(a.id)).toMatchObject([{ status: "sent" }]);
  });

  test("a las 23 horas sin confirmar se abandona: el proveedor ya no recordaría la llave", async () => {
    const a = await shop("now() + interval '71 hours'");
    sim.faults = [{ times: 1, lost: true }];
    await sendTrialNotices();
    await later();
    await db.admin("update private.trial_notices set unconfirmed_since = now() - interval '23 hours 1 minute' where business_id = $1", [a.id]);
    sim.age(25);
    expect(await sendTrialNotices()).toMatchObject({ ok: false, sent: 0, failed: 1 });
    expect(sim.inbox).toHaveLength(1);
    expect(await rows(a.id)).toMatchObject([{ status: "failed" }]);
  });
});

describe("fallos del proveedor", () => {
  const sender = (timeoutMs?: number) => {
    const s = readNoticesSetup(process.env);
    if (s.status !== "ready") throw new Error(s.status);
    return createResendSender(s.config, timeoutMs);
  };
  const message = () => ({ key: randomUUID(), to: "a@correo.test", subject: "s", text: "t", html: "h" });

  test("distingue lo pasajero, lo definitivo y lo que detiene todo", async () => {
    const cases: [number, string, string | undefined, string, boolean][] = [
      [500, "application_error", undefined, "retry", false], [503, "service_unavailable", undefined, "retry", false], [429, "rate_limit_exceeded", undefined, "retry", true],
      [409, "concurrent_idempotent_requests", undefined, "retry", false], [409, "invalid_idempotent_request", undefined, "rejected", false],
      [422, "validation_error", "Invalid `to` field", "rejected", true], [400, "validation_error", "API key is invalid", "blocked", true],
      [401, "missing_api_key", undefined, "blocked", true], [403, "validation_error", "The domain is not verified", "blocked", true],
      [429, "daily_quota_exceeded", undefined, "blocked", true], [429, "monthly_quota_exceeded", undefined, "blocked", true],
    ];
    for (const [status, name, text, outcome, certain] of cases) {
      sim.faults = [{ times: 1, status, name, message: text, retryAfter: 7 }];
      expect(await sender()(message())).toEqual({ status: outcome, code: `${name}_${status}`, certain, waitSeconds: 7 });
    }
    expect(sim.inbox).toHaveLength(0);
    sim.faults = [{ times: 1, slow: 400 }];
    expect(await sender(100)(message())).toMatchObject({ status: "retry", code: "timeout", certain: false });
  });

  test("un correo imposible no se repite; los demás sí salen", async () => {
    const [bad, good] = [await shop("now() + interval '50 hours'"), await shop()];
    sim.faults = [{ times: 9, to: new RegExp(await email(bad.user)), status: 422, name: "validation_error", message: `Invalid to: ${await email(bad.user)}` }];
    expect(await sendTrialNotices()).toMatchObject({ ok: false, sent: 1, failed: 1 });
    await later();
    expect(await sendTrialNotices()).toMatchObject({ ok: true, sent: 0, failed: 0 });
    expect(await rows(good.id)).toMatchObject([{ status: "sent" }]);
    // Ni el correo ni el mensaje del proveedor quedan guardados.
    expect(JSON.stringify(await rows(bad.id))).not.toMatch(/@|Invalid/);
  });

  test("con la llave mala se detiene al primero, no gasta intentos y se recupera al corregirla", async () => {
    const shops = [await shop(), await shop(), await shop()];
    vi.stubEnv("RESEND_API_KEY", "otra");
    for (let i = 0; i < 10; i++) {
      expect(await sendTrialNotices()).toMatchObject({ ok: false, blocked: true, sent: 0, failed: 0 });
      await later();
    }
    expect(sim.requests).toBe(10);
    vi.stubEnv("RESEND_API_KEY", sim.apiKey);
    expect(await sendTrialNotices()).toMatchObject({ ok: true, sent: 3 });
    for (const s of shops) expect(await rows(s.id)).toMatchObject([{ status: "sent", attempts: 1 }]);
  });

  test("lo pasajero espera cada vez más, se detiene a los tres seguidos y se abandona al octavo intento", async () => {
    const shops = [await shop(), await shop(), await shop(), await shop()];
    sim.faults = [{ times: 999, status: 429, name: "rate_limit_exceeded" }];
    expect(await sendTrialNotices()).toMatchObject({ ok: false, retry: 3, remaining: 4 });
    expect(sim.requests).toBe(3);
    const wait = "select round(extract(epoch from retry_at - last_error_at) / 60)::int as m, status from private.trial_notices where business_id = $1";
    await db.admin("update private.subscriptions set status = 'courtesy' where business_id <> $1", [shops[0].id]);
    await db.admin("delete from private.trial_notices");
    const waits: unknown[] = [];
    for (let i = 0; i < 8; i++) {
      await sendTrialNotices();
      waits.push((await db.admin<Json>(wait, [shops[0].id]))[0]);
      await later();
    }
    expect(waits.slice(0, 3)).toEqual([15, 30, 60].map((m) => ({ m, status: "pending" })));
    expect(waits[7]).toEqual({ m: null, status: "failed" });
    expect(await sendTrialNotices()).toMatchObject({ sent: 0, failed: 0 });
  });
});

describe("ruta", () => {
  const post = (secret?: string) => POST(new Request("http://x/api/avisos/enviar", { method: "POST", headers: secret ? { authorization: `Bearer ${secret}` } : {} }));
  test("sin el secreto correcto responde 401 y no toca nada; con secreto corto, 503", async () => {
    await shop();
    for (const s of [undefined, "otro", cronSecret.slice(1)]) expect((await post(s)).status).toBe(401);
    vi.stubEnv("NOTICES_CRON_SECRET", "corto");
    expect((await post("corto")).status).toBe(503);
    expect(sim.requests).toBe(0);
  });

  test("apagado o a medias: 503 y nada se rompe", async () => {
    const a = await shop();
    for (const off of [{ RESEND_API_KEY: "", EMAIL_FROM: "" }, { EMAIL_FROM: "" }]) {
      for (const [k, v] of Object.entries(off)) vi.stubEnv(k, v);
      const r = await post(cronSecret);
      expect([r.status, await r.json()]).toEqual([503, { ok: false, code: "not_configured" }]);
    }
    expect(await rows(a.id)).toEqual([]);
  });

  test("con el cobro apagado no sale ningún aviso ni se gasta su turno", async () => {
    const a = await shop();
    vi.stubEnv("STRIPE_SECRET_KEY", "");
    expect((await post(cronSecret)).status).toBe(503);
    expect(sim.requests).toBe(0);
    expect(await rows(a.id)).toEqual([]);
    vi.stubEnv("STRIPE_SECRET_KEY", billingOn.STRIPE_SECRET_KEY);
    expect(await sendTrialNotices()).toMatchObject({ sent: 1 });
  });

  test("responde solo conteos y respeta el tope por ejecución", async () => {
    for (let i = 0; i < 5; i++) await shop();
    expect(await sendTrialNotices(2)).toMatchObject({ sent: 2, remaining: 3 });
    expect(await sendTrialNotices(50, 0)).toMatchObject({ sent: 0, remaining: 3 });
    const r = await post(cronSecret);
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(await r.json()).toEqual({ ok: true, sent: 3, failed: 0, retry: 0, skipped: 0, blocked: false, remaining: 0 });
    const [{ n }] = await db.admin<{ n: number }>("select jsonb_array_length(public.trial_notices_due(100000) -> 'items')::int as n");
    expect(n).toBe(0);
  });

  test("con negocios anotados para probar, los demás no reciben nada", async () => {
    const [a, b] = [await shop(), await shop()];
    vi.stubEnv("NOTICES_TEST_BUSINESSES", a.slug);
    expect(await sendTrialNotices()).toMatchObject({ sent: 1, remaining: 0 });
    expect(await rows(b.id)).toEqual([]);
  });
});

describe("permisos y panel", () => {
  test("las RPC de envío son solo del servidor y la tabla no se lee por la API", async () => {
    const fns = await db.admin<Json>(`select p.proname as fn, has_function_privilege('anon', p.oid, 'execute') as anon, has_function_privilege('authenticated', p.oid, 'execute') as auth, has_function_privilege('service_role', p.oid, 'execute') as service
      from pg_proc p where p.proname like '%trial\\_notice%' order by 1`);
    expect(fns).toEqual([
      { fn: "platform_trial_notices_status", anon: false, auth: true, service: false },
      { fn: "trial_notice_begin", anon: false, auth: false, service: true }, { fn: "trial_notice_finish", anon: false, auth: false, service: true },
      { fn: "trial_notice_kind", anon: false, auth: false, service: false }, { fn: "trial_notice_targets", anon: false, auth: false, service: false },
      { fn: "trial_notices_due", anon: false, auth: false, service: true },
    ]);
    expect(await db.admin("select relrowsecurity from pg_class where oid = 'private.trial_notices'::regclass")).toEqual([{ relrowsecurity: true }]);
    await expect(db.service("select * from private.trial_notices")).rejects.toThrow(/permission denied/);
    await expect(db.as(await db.createUser({ email: "x@correo.test" }), "select * from private.trial_notices")).rejects.toThrow(/permission denied/);
  });

  test("la base impide dos avisos iguales aunque se escriba a mano", async () => {
    const a = await shop();
    await sendTrialNotices();
    await expect(db.admin("insert into private.trial_notices (business_id, user_id, kind, trial_ends_at) select business_id, user_id, kind, trial_ends_at from private.trial_notices where business_id = $1", [a.id])).rejects.toThrow(/duplicate key/);
  });

  test("el panel cuenta los fallos sin decir de quién, y solo para administradores", async () => {
    const admin = await db.createUser({ email: "plataforma@plataforma.test" });
    await db.admin("insert into private.platform_admins (user_id) values ($1)", [admin]);
    await db.enrollMfa(admin);
    const [a] = [await shop(), await shop()];
    sim.faults = [{ times: 1, status: 422, name: "validation_error" }, { times: 1, status: 500 }];
    await sendTrialNotices();
    const status = await db.rpc(admin, "platform_trial_notices_status", []);
    expect(status).toEqual({ ok: true, failed: 1, pending: 1, last_sent_at: null });
    await db.admin("update private.trial_notices set last_error_at = now() - interval '8 days' where last_error_at is not null");
    expect(await db.rpc(admin, "platform_trial_notices_status", [])).toMatchObject({ failed: 0, pending: 0 });
    expect(await db.rpc(admin, "platform_trial_notices_status", [], "aal1")).toEqual({ ok: false, code: "mfa_required" });
    expect(await db.rpc(a.user, "platform_trial_notices_status", [])).toEqual({ ok: false, code: "forbidden" });
  });
});
