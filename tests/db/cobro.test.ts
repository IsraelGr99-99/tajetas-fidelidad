import { randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import type { BillingDb } from "@/lib/billing/db";
import { StripeSimulator, simulatorEnv } from "../stripe/simulator";
import { type Json, TestDb } from "./harness";

/** ADR-044: el servidor real de cobro contra PostgreSQL y un Stripe simulado. */
vi.mock("server-only", () => ({}));
let db: TestDb;
let queue: Promise<unknown> = Promise.resolve();
/** PGlite tiene una sola conexión: las llamadas hacen fila. La concurrencia real se prueba aparte, contra Supabase local. */
const call: BillingDb = (fn, args) => {
  const names = Object.keys(args);
  const run = queue.then(async () => {
    const [row] = await db.service<{ r: { ok: boolean } & Json }>(`select public.${fn}(${names.map((n, i) => `${n} => $${i + 1}`).join(", ")}) as r`,
      names.map((n) => (n === "p_items" ? JSON.stringify(args[n]) : args[n])));
    return row.r;
  });
  queue = run.catch(() => {});
  return run;
};
let dbDown: RegExp | null = null;
vi.mock("@/lib/billing/db", () => ({
  createBillingDb: () => (fn: string, args: Record<string, unknown>) => (dbDown?.test(fn) ? Promise.reject(new Error("db_unavailable")) : call(fn as "billing_x", args)),
}));

const { POST: webhook } = await import("@/app/api/stripe/webhook/route");
const { POST: cron } = await import("@/app/api/stripe/conciliar/route");
const { startCheckout, openPortal, closeOpenCheckouts } = await import("@/lib/billing/checkout");
const { syncBusiness } = await import("@/lib/billing/sync");
const { reconcile } = await import("@/lib/billing/reconcile");
const { billingDeps } = await import("@/lib/billing/deps");
const { createStripe } = await import("@/lib/billing/stripe");
const { isLive } = await import("@/domain/billing/subscription");

const APP = "http://localhost:3305";
const TERMS = "2026-12-31-borrador";
let sim: StripeSimulator;
let receiver: ReturnType<typeof createServer>;
const cronSecret = randomBytes(24).toString("hex");

beforeAll(async () => {
  db = await TestDb.create();
  receiver = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const r = await webhook(new Request(`http://app${req.url}`, { method: "POST", headers: req.headers as Record<string, string>, body: Buffer.concat(chunks) }));
    res.writeHead(r.status);
    res.end(await r.text());
  });
  await new Promise<void>((resolve) => receiver.listen(0, "127.0.0.1", resolve));
});
afterAll(async () => { receiver.close(); await db.close(); });
beforeEach(async () => {
  sim = await new StripeSimulator().start();
  for (const [k, v] of Object.entries({ ...simulatorEnv(sim), BILLING_CRON_SECRET: cronSecret })) vi.stubEnv(k, v);
  vi.spyOn(console, "error").mockImplementation(() => {});
  await db.admin("delete from private.rate_limit_hits");
});
afterEach(async () => {
  dbDown = null;
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await sim.stop();
  await db.admin("update private.billing_accounts set reconcile_at = now()");
});

const deps = () => billingDeps()!;
const connect = () => { sim.webhookUrl = `http://127.0.0.1:${(receiver.address() as AddressInfo).port}/api/stripe/webhook`; };
async function business(status = "trial", at: Record<string, string> = { trial_ends_at: "now() + interval '10 days'" }) {
  const [{ id }] = await db.admin<{ id: string }>("insert into public.businesses (slug, name) values ($1, 'Panadería Sol') returning id", [`b-${randomUUID().slice(0, 8)}`]);
  await db.setSubscription(id, status, at);
  return id;
}
type Sub = { status: string; suspended_at: string | null; cancel_at_period_end: boolean; past_due_since: Date | null; ended_at: Date | null; external_subscription_id: string | null; version: number; current_period_end: Date };
const local = async (id: string) => (await db.admin<Sub>("select * from private.subscriptions where business_id = $1", [id]))[0];
const access = async (id: string) => (await db.admin<{ a: string }>("select private.business_access($1) as a", [id]))[0].a;
const account = async (id: string) => (await db.admin<Json>("select * from private.billing_accounts where business_id = $1", [id]))[0];
const notices = async (id: string | null) => (await db.admin<{ kind: string }>("select kind from private.billing_notices where business_id is not distinct from $1 order by id", [id])).map((n) => n.kind);
const start = (id: string, chargeNow = false) => startCheckout(deps(), { businessId: id, expectChargeNow: chargeNow, appUrl: APP });
const sessionOf = (r: Awaited<ReturnType<typeof start>>) => ("url" in r ? r.url.split("/").at(-1)! : "");
/** Contrata sin avisos automáticos y devuelve la suscripción. */
async function contracted(status = "trial", at?: Record<string, string>) {
  const id = await business(status, at);
  const sub = sim.pay(sessionOf(await start(id, status !== "trial")));
  await syncBusiness(deps(), id, "owner");
  return { id, sub };
}
const post = (body: string, signature: string | null) => webhook(new Request("http://app/api/stripe/webhook", { method: "POST", body, headers: signature ? { "stripe-signature": signature } : {} }));
const send = async (event: object, options?: Parameters<StripeSimulator["sign"]>[1]) => { const body = JSON.stringify(event); const r = await post(body, sim.sign(body, options)); return [r.status, (await r.json() as { code: string }).code]; };

describe("contratar", () => {
  test("durante la prueba conserva sus días; el servidor fija cliente, precio, fechas y regresos", async () => {
    const id = await business();
    const r = await start(id);
    expect(r).toMatchObject({ ok: true, url: expect.stringContaining("/pagar/") });
    const session = sim.sessions.get(sessionOf(r))!;
    const p = session._params as Json;
    const [{ end }] = await db.admin<{ end: string }>("select ceil(extract(epoch from trial_ends_at))::text as end from private.subscriptions where business_id = $1", [id]);
    expect(p).toMatchObject({ mode: "subscription", client_reference_id: id, success_url: `${APP}/negocio/suscripcion/confirmacion`, cancel_url: `${APP}/negocio/suscripcion?pago=sin-terminar`,
      allowed_payment_method_types: { 0: "card" }, line_items: { 0: { price: sim.priceId, quantity: "1" } } });
    expect(Math.abs(Number((p.subscription_data as Json).trial_end) - Number(end))).toBeLessThanOrEqual(1);
    // A Stripe solo viaja el nombre del negocio: ni correo ni nombre de personas.
    expect(Object.keys([...sim.customers.values()][0]).sort()).toEqual(["created", "id", "livemode", "metadata", "name", "object"]);
  });

  test("abrir o pagar la página no cambia nada aquí hasta que el servidor consulta a Stripe", async () => {
    const id = await business("trial", { trial_ends_at: "now() - interval '10 days'" });
    const page = sessionOf(await start(id, true));
    expect(await access(id)).toBe("redeem_only");
    sim.pay(page);
    expect(await local(id)).toMatchObject({ status: "trial" });
    expect(await syncBusiness(deps(), id, "owner")).toMatchObject({ ok: true, remoteStatus: "active", live: true, changed: true });
    expect([await access(id), (await local(id)).status]).toEqual(["full", "active"]);
  });

  test("con menos de 48 horas de prueba recorre el primer cobro a favor del negocio, y repetir da la misma página", async () => {
    const id = await business("trial", { trial_ends_at: "now() + interval '3 hours'" });
    const first = await start(id);
    const trialEnd = Number(((sim.sessions.get(sessionOf(first))!._params as Json).subscription_data as Json).trial_end);
    expect(trialEnd - Date.now() / 1000).toBeGreaterThan(48 * 3600);
    await new Promise((resolve) => setTimeout(resolve, 1100));
    expect(await start(id)).toEqual(first);
  });

  test("si la pantalla prometía otra fecha de cobro, no abre la página", async () => {
    expect(await start(await business("trial", { trial_ends_at: "now() - interval '1 hour'" }), false)).toEqual({ ok: false, code: "charge_changed" });
    expect(await start(await business(), true)).toEqual({ ok: false, code: "charge_changed" });
  });

  test("doble clic, dos pestañas y dos dueños: una sola página, un solo cliente y una sola suscripción", async () => {
    const id = await business();
    const results = await Promise.all(Array.from({ length: 6 }, () => start(id)));
    const urls = new Set(results.flatMap((r) => ("url" in r ? [r.url] : [])));
    expect(urls.size).toBe(1);
    // Quien no obtuvo la página recibió «espera», nunca otra.
    for (const r of results) expect(r.ok || (r as { code: string }).code === "busy").toBe(true);
    expect([...sim.sessions.values()].filter((s) => s.status === "open")).toHaveLength(1);
    expect((await account(id)).customer_id).toBe([...sim.sessions.values()][0].customer);
    sim.pay([...urls][0].split("/").at(-1)!);
    expect(await start(id)).toEqual({ ok: true, confirm: true });
    expect(await start(id)).toEqual({ ok: false, code: "already_subscribed" });
    expect(sim.subscriptions.size).toBe(1);
  });

  test("una página anterior abierta se cierra antes de crear otra", async () => {
    const id = await business();
    const old = sessionOf(await start(id));
    await db.admin("update private.subscriptions set trial_ends_at = now() + interval '20 days' where business_id = $1", [id]); // la plataforma extendió la prueba
    const next = sessionOf(await start(id));
    expect(next).not.toBe(old);
    expect(sim.sessions.get(old)!.status).toBe("expired");
    expect(() => sim.pay(old)).toThrow();
  });

  test("si la página anterior se pagó justo antes, no crea otra: confirma la existente", async () => {
    const id = await business();
    const old = sessionOf(await start(id));
    await db.admin("update private.subscriptions set trial_ends_at = now() + interval '20 days' where business_id = $1", [id]);
    sim.pay(old);
    expect(await start(id)).toEqual({ ok: true, confirm: true });
    expect([sim.sessions.size, sim.subscriptions.size]).toEqual([1, 1]);
  });

  test("al caducar la página abre un intento nuevo", async () => {
    const id = await business();
    const old = sessionOf(await start(id));
    sim.sessions.get(old)!.expires_at = 1;
    expect(sessionOf(await start(id))).not.toBe(old);
  });

  test("respuesta perdida y tiempo agotado: reintentar no duplica cliente ni página", async () => {
    const id = await business();
    sim.faults = [{ match: /POST \/v1\/customers$/, kind: "drop_after", times: 1 }, { match: /POST \/v1\/checkout\/sessions$/, kind: "drop_after", times: 1 }];
    expect((await start(id)).ok).toBe(true); // el paquete repite con la misma llave
    expect([sim.customers.size, sim.sessions.size]).toEqual([1, 1]);

    const other = await business();
    sim.faults = [{ match: /checkout\/sessions$/, kind: "timeout", times: 9 }];
    const slow = { ...deps(), stripe: createStripe(deps().config, { timeout: 150 }) };
    expect(await startCheckout(slow, { businessId: other, expectChargeNow: false, appUrl: APP })).toEqual({ ok: false, code: "stripe" });
    sim.faults = [];
    expect((await start(other)).ok).toBe(true);
    expect(await access(other)).toBe("full");
  });

  test("cortesía, suspensión y otro modo de llaves no contratan", async () => {
    expect(await start(await business("courtesy", {}), true)).toEqual({ ok: false, code: "courtesy" });
    expect(await start(await business("trial", { trial_ends_at: "now() + interval '9 days'", suspended_at: "now()" }))).toEqual({ ok: false, code: "suspended" });
    const id = await business();
    await start(id);
    await db.admin("update private.billing_accounts set livemode = true where business_id = $1", [id]);
    expect(await start(id)).toEqual({ ok: false, code: "mode_mismatch" });
    expect(await openPortal(deps(), id, APP)).toEqual({ ok: false, code: "mode_mismatch" });
    expect(sim.sessions.size).toBe(1);
  });

  test("portal: solo con cliente, y regresa a la app", async () => {
    expect(await openPortal(deps(), await business(), APP)).toEqual({ ok: false, code: "unavailable" });
    const { id } = await contracted();
    const r = await openPortal(deps(), id, APP);
    expect(r).toMatchObject({ ok: true, url: expect.stringContaining(encodeURIComponent(`${APP}/negocio/suscripcion`)) });
  });
});

describe("estados de Stripe", () => {
  const past = () => Math.floor(Date.now() / 1000) - 3 * 86_400;
  test.each<[string, string, string]>([
    ["trialing", "active", "full"], ["active", "active", "full"], ["past_due", "past_due", "grace"], ["unpaid", "past_due", "grace"],
    ["paused", "past_due", "grace"], ["canceled", "canceled", "redeem_only"],
  ])("%s → %s (%s)", async (remote, status, expected) => {
    const { id, sub } = await contracted("trial", { trial_ends_at: "now() + interval '9 days'" });
    Object.assign(sub, { status: remote, ended_at: remote === "canceled" ? past() : null });
    sim.invoices.get(sub.latest_invoice)!.status = "open";
    expect(await syncBusiness(deps(), id, "owner")).toMatchObject({ ok: true, remoteStatus: remote });
    expect([(await local(id)).status, await access(id), (await account(id)).remote_status]).toEqual([status, expected, remote]);
  });
  test.each(["incomplete", "incomplete_expired"])("%s no da acceso ni quita el que tenía", async (remote) => {
    for (const [trial, expected] of [["+ interval '9 days'", "full"], ["- interval '10 days'", "redeem_only"]]) {
      const id = await business("trial", { trial_ends_at: `now() ${trial}` });
      await start(id, expected !== "full");
      sim.addSubscription((await account(id)).customer_id as string, { status: remote, metadata: { business_id: id } });
      expect(await syncBusiness(deps(), id, "owner")).toMatchObject({ ok: true, live: isLive(remote), changed: false });
      expect([await access(id), (await local(id)).status]).toEqual([expected, "trial"]);
    }
  });

  test("la gracia cuenta desde la factura que falló aunque el aviso llegue tarde, y unpaid no la reinicia", async () => {
    const { id, sub } = await contracted("canceled", { ended_at: "now() - interval '1 day'" });
    const failedAt = Math.floor(Date.now() / 1000) - 8 * 86_400;
    sim.renew(sub, false, failedAt);
    await syncBusiness(deps(), id, "webhook");
    expect((await local(id)).past_due_since!.getTime() / 1000).toBe(failedAt);
    expect(await access(id)).toBe("redeem_only");
    sub.status = "unpaid";
    sim.invoices.get(sub.latest_invoice)!.created = Math.floor(Date.now() / 1000);
    await syncBusiness(deps(), id, "webhook");
    expect((await local(id)).past_due_since!.getTime() / 1000).toBe(failedAt);
    sim.payOpenInvoice(sub);
    await syncBusiness(deps(), id, "webhook");
    expect([await access(id), (await local(id)).past_due_since]).toEqual(["full", null]);
  });

  test("cancelación programada por cualquiera de los dos campos; al terminar, solo canje; y puede volver a contratar", async () => {
    for (const change of [{ cancel_at: Math.floor(Date.now() / 1000) + 5 * 86_400 }, { cancel_at_period_end: true }]) {
      const { id, sub } = await contracted();
      Object.assign(sub, change);
      await syncBusiness(deps(), id, "webhook");
      expect(await local(id)).toMatchObject({ status: "active", cancel_at_period_end: true });
      if (change.cancel_at) expect((await local(id)).current_period_end.getTime() / 1000).toBe(change.cancel_at);
      sim.end(sub);
      await syncBusiness(deps(), id, "webhook");
      expect([(await local(id)).status, await access(id)]).toEqual(["canceled", "redeem_only"]);
      const again = sim.pay(sessionOf(await start(id, true)));
      await syncBusiness(deps(), id, "webhook");
      expect(await local(id)).toMatchObject({ status: "active", external_subscription_id: again.id });
    }
  });

  test("terminó la vieja y ya hay otra: aplica las dos en orden, sin conflicto", async () => {
    const { id, sub } = await contracted();
    sim.end(sub);
    const next = sim.addSubscription(sub.customer, { metadata: { business_id: id } });
    expect(await syncBusiness(deps(), id, "webhook")).toMatchObject({ ok: true, live: true });
    expect(await local(id)).toMatchObject({ status: "active", external_subscription_id: next.id });
  });

  test("al volver a contratar, dos consultas simultáneas no chocan por la suscripción vieja", async () => {
    const { id, sub } = await contracted();
    sim.end(sub);
    await syncBusiness(deps(), id, "webhook");
    const next = sim.addSubscription(sub.customer, { metadata: { business_id: id } });
    sim.slowReads = { match: /GET \/v1\/subscriptions/, ms: 150, times: 3 };
    const results = await Promise.all([1, 2, 3].map(() => syncBusiness(deps(), id, "webhook")));
    for (const r of results) expect(r).toMatchObject({ ok: true, live: true });
    expect(await local(id)).toMatchObject({ status: "active", external_subscription_id: next.id });
    expect(await account(id)).toMatchObject({ sync_error: null, remote_status: "active" });
  });

  test("otro precio, otro negocio y duplicadas: no se aplican y quedan como pendiente", async () => {
    const id = await business("trial", { trial_ends_at: "now() - interval '10 days'" });
    await start(id, true);
    const customer = (await account(id)).customer_id as string;
    sim.addSubscription(customer, { metadata: { business_id: id }, price: "price_ajeno" });
    sim.addSubscription(customer, { metadata: { business_id: randomUUID() } });
    expect(await syncBusiness(deps(), id, "owner")).toMatchObject({ ok: true, live: false, changed: false });
    expect(await access(id)).toBe("redeem_only");
    expect((await notices(id)).sort()).toEqual(["wrong_business", "wrong_price"]);

    const { id: other, sub } = await contracted();
    sim.addSubscription(sub.customer, { metadata: { business_id: other } });
    await syncBusiness(deps(), other, "owner");
    await syncBusiness(deps(), other, "owner");
    expect(await notices(other)).toEqual(["duplicate_subscription"]);
    expect((await local(other)).external_subscription_id).toBe(sub.id);
  });

  test("un precio anterior sigue valiendo si está en la lista de aceptados", async () => {
    const { id, sub } = await contracted();
    const old = sub.items.data[0].price.id;
    vi.stubEnv("STRIPE_PRICE_ID", "price_nuevo");
    await syncBusiness(deps(), id, "owner");
    expect(await account(id)).toMatchObject({ sync_error: "subscription_missing" });
    expect(await access(id)).toBe("full"); // ante la duda no se corta
    vi.stubEnv("STRIPE_ACCEPTED_PRICE_IDS", old);
    await syncBusiness(deps(), id, "owner");
    expect(await account(id)).toMatchObject({ sync_error: null });
  });
});

describe("webhook", () => {
  test("firma: ausente, falsa, de otro secreto, cuerpo alterado, vieja y futura se rechazan sin tocar la base", async () => {
    const event = { id: "evt_x", object: "event", type: "invoice.paid", livemode: false, data: { object: { id: "in_x", customer: "cus_x" } } };
    const body = JSON.stringify(event);
    const now = Math.floor(Date.now() / 1000);
    for (const [b, s] of [[body, null], [body, "t=1,v1=abc"], [body, ""], [body, sim.sign(body, { secret: "otro" })], [body.replace("cus_x", "cus_y"), sim.sign(body)],
      [body, sim.sign(body, { at: now - 301 })], [body, sim.sign(body).replace("v1=", "v0=")]] as const) expect((await post(b, s)).status).toBe(400);
    expect(await db.admin("select 1 from private.billing_events where event_id = 'evt_x'")).toEqual([]);
    expect(sim.log).toEqual([]);
    // Durante un cambio de secreto llegan dos firmas: basta una válida. Los campos desconocidos no estorban.
    const [t, v1] = sim.sign(body).split(",");
    expect((await post(body, `${t},v1=${"a".repeat(64)},${v1},payload=x`)).status).toBe(200);
  });

  test("cuerpo enorme, basura firmada, otro modo, tipo que no se usa y cobro apagado", async () => {
    const huge = "x".repeat(256 * 1024 + 1);
    expect((await post(huge, sim.sign(huge))).status).toBe(413);
    for (const junk of ["no es json", "{}", '{"object":"v2.core.event","id":"e","type":"x"}']) expect((await post(junk, sim.sign(junk))).status).toBe(400);
    const event = { id: "evt_live", object: "event", type: "invoice.paid", livemode: true, data: { object: { customer: "cus_x" } } };
    expect(await send(event)).toEqual([400, "wrong_mode"]);
    expect(await send({ ...event, livemode: false, type: "customer.created" })).toEqual([200, "not_needed"]);
    expect(await db.admin("select 1 from private.billing_events where event_id = 'evt_live'")).toEqual([]);
    vi.stubEnv("STRIPE_SECRET_KEY", "");
    expect((await post("{}", "x")).status).toBe(503);
  });

  test("de extremo a extremo: pagar activa por aviso; repetirlo no vuelve a aplicar", async () => {
    const id = await business("trial", { trial_ends_at: "now() - interval '8 days'" });
    const page = sessionOf(await start(id, true));
    connect();
    sim.pay(page);
    await vi.waitFor(async () => expect((await local(id)).status).toBe("active"));
    await vi.waitFor(async () => expect(await db.admin("select 1 from private.billing_events where business_id = $1 and status = 'done'", [id])).toHaveLength(3));
    const { version } = await local(id);
    const before = sim.log.length;
    for (const event of sim.events) expect(await sim.deliver(event)).toBe(200);
    expect((await local(id)).version).toBe(version);
    expect(sim.log.length).toBe(before); // ni siquiera volvió a preguntar
  });

  test("avisos en desorden y tardíos: manda lo que Stripe dice hoy, no lo que trae el aviso", async () => {
    const { id, sub } = await contracted();
    const old = await sim.emit("customer.subscription.updated", sub); // «trialing»
    sim.end(sub);
    const deleted = sim.events.at(-1)!;
    expect(await send(deleted)).toEqual([200, "applied"]);
    expect(await send(old)).toEqual([200, "unchanged"]);
    expect((await local(id)).status).toBe("canceled");
    // Un contenido inventado pero bien firmado tampoco decide el estado.
    expect(await send({ ...old, id: "evt_inventado", data: { object: { ...sub, status: "active" } } })).toEqual([200, "unchanged"]);
    expect((await local(id)).status).toBe("canceled");
  });

  test("dos entregas a la vez: la respuesta vieja que llega tarde no pisa a la nueva", async () => {
    const { id, sub } = await contracted();
    sim.slowReads = { match: /GET \/v1\/subscriptions/, ms: 400, times: 1 };
    const late = sim.emit("customer.subscription.updated", sub).then((e) => send(e)); // leerá «trialing» y tardará
    await vi.waitFor(() => expect(sim.slowReads!.times).toBe(0));
    sim.end(sub);
    expect(await send(sim.events.at(-1)!)).toEqual([200, "applied"]);
    expect(await late).toEqual([200, "unchanged"]);
    expect((await local(id)).status).toBe("canceled");
    expect(await db.admin("select 1 from private.billing_events where business_id = $1 and status <> 'done'", [id])).toEqual([]);
  });

  test("caída a media operación: responde 500, no cambia el acceso y el reintento lo aplica", async () => {
    const { id, sub } = await contracted();
    sim.renew(sub, false);
    const event = sim.events.find((e) => e.type === "invoice.payment_failed")!;
    sim.faults = [{ match: /subscriptions/, kind: "status", status: 500, times: 2 }];
    expect(await send(event)).toEqual([500, "stripe_error"]);
    expect(await account(id)).toMatchObject({ sync_error: "stripe_error" });
    expect((await local(id)).status).toBe("active");
    // Ahora cae la base justo al aplicar, ya con la respuesta de Stripe.
    dbDown = /apply_sync/;
    expect((await send(event))[0]).toBe(500);
    dbDown = null;
    expect(await send(event)).toEqual([200, "applied"]);
    expect(await db.admin("select status, attempts from private.billing_events where event_id = $1", [event.id])).toEqual([{ status: "done", attempts: 3 }]);
    expect([await access(id), (await account(id)).sync_error]).toEqual(["grace", null]);
  });

  test("tiempo agotado consultando: se anota como fallo y no corta el servicio", async () => {
    const { id } = await contracted();
    sim.faults = [{ match: /subscriptions/, kind: "timeout", times: 9 }];
    expect(await syncBusiness({ ...deps(), stripe: createStripe(deps().config, { timeout: 100 }) }, id, "webhook")).toEqual({ ok: false, code: "stripe_unreachable" });
    expect([await access(id), (await account(id)).sync_error]).toEqual(["full", "stripe_unreachable"]);
  });

  test("cliente desconocido: se ignora; si es nuestro precio y sigue viva, queda como huérfana", async () => {
    const sub = sim.addSubscription("cus_desconocido", { metadata: { business_id: randomUUID() } });
    expect(await send(await sim.emit("customer.subscription.created", sub))).toEqual([200, "unknown_customer"]);
    expect(await notices(null)).toContain("orphan_subscription");
  });

  test("reembolso y contracargo: pendiente en el panel, sin cortar el servicio y sin duplicarse", async () => {
    const { id, sub } = await contracted();
    const charge = [...sim.charges.values()].find((c) => c.customer === sub.customer)!;
    const refund = await sim.emit("charge.refunded", { ...charge, amount_refunded: 100 });
    const dispute = await sim.emit("charge.dispute.created", { id: "du_1", object: "dispute", charge: charge.id });
    for (const e of [refund, dispute, refund, { ...dispute, id: "evt_otro" }]) expect((await send(e))[0]).toBe(200);
    expect(await notices(id)).toEqual(["refund", "dispute"]);
    expect([(await local(id)).status, await access(id)]).toEqual(["active", "full"]);
  });

  test("los registros no llevan correos, nombres, montos ni el contenido del aviso", async () => {
    const { sub } = await contracted();
    sim.faults = [{ match: /subscriptions/, kind: "status", status: 500, times: 2 }];
    await send(await sim.emit("customer.subscription.updated", { ...sub, customer_email: "ana@correo.test" }));
    const logged = JSON.stringify(vi.mocked(console.error).mock.calls);
    expect(logged).toContain("stripe_error");
    expect(logged).not.toMatch(/ana@|Panadería|12345|Fallo simulado/);
    const [row] = await db.admin("select * from private.billing_events order by received_at desc limit 1");
    expect(Object.keys(row).sort()).toEqual(["attempts", "business_id", "code", "event_id", "livemode", "processed_at", "received_at", "status", "type"]);
  });
});

describe("conciliación", () => {
  const run = (auth?: string) => cron(new Request("http://app/api/stripe/conciliar", { method: "POST", headers: auth ? { authorization: auth } : {} }));
  const pending = (id: string) => db.admin("update private.billing_accounts set reconcile_at = null where business_id = $1", [id]);

  test("solo con su propio secreto", async () => {
    for (const auth of [undefined, "Bearer x", `Basic ${cronSecret}`, `Bearer ${cronSecret}x`]) expect((await run(auth)).status).toBe(401);
    vi.stubEnv("BILLING_CRON_SECRET", "");
    expect((await run("Bearer ")).status).toBe(503);
  });

  test("corrige avisos perdidos y lo deja en bitácora; la segunda vez no hay nada que corregir", async () => {
    const { id, sub } = await contracted();
    sim.renew(sub, false); // nadie entregó el aviso
    await pending(id);
    const r = await run(`Bearer ${cronSecret}`);
    expect([r.status, await r.json()]).toEqual([200, expect.objectContaining({ ok: true, reviewed: 1, fixed: 1, failed: 0, remaining: 0 })]);
    expect((await local(id)).status).toBe("past_due");
    expect(await db.admin("select details->>'after' as after from public.audit_log where action = 'billing.reconcile_fixed' and entity_id = $1", [id])).toEqual([{ after: "past_due" }]);
    expect(await reconcile(deps())).toMatchObject({ reviewed: 0, fixed: 0 });
  });

  test("por lotes, y lo que falla se reintenta en una hora, no mañana", async () => {
    const ids = [];
    for (let i = 0; i < 3; i += 1) ids.push((await contracted()).id);
    for (const id of ids) await pending(id);
    expect(await reconcile(deps(), { limit: 2 })).toMatchObject({ reviewed: 2, remaining: 1 });
    expect(await reconcile(deps(), { limit: 2 })).toMatchObject({ reviewed: 1, remaining: 0 });
    await pending(ids[0]);
    sim.faults = [{ match: /subscriptions/, kind: "status", status: 500, times: 2 }];
    expect(await reconcile(deps())).toMatchObject({ ok: false, failed: 1 });
    expect(await reconcile(deps())).toMatchObject({ reviewed: 0 });
    await db.admin("update private.billing_accounts set reconcile_at = reconcile_at - interval '61 minutes' where business_id = $1", [ids[0]]);
    expect(await reconcile(deps())).toMatchObject({ ok: true, reviewed: 1 });
  });

  test("encuentra suscripciones vivas que aquí no existen, avanzando por páginas", async () => {
    await db.admin("update private.billing_reconciliation set swept_at = null, sweep_cursor = null");
    for (let i = 0; i < 101; i += 1) sim.addSubscription(`cus_h${i}`);
    expect(await reconcile(deps(), { pages: 1 })).toMatchObject({ swept: false });
    expect(await reconcile(deps(), { pages: 1 })).toMatchObject({ swept: true });
    const [{ n }] = await db.admin<{ n: number }>("select count(*)::int as n from private.billing_notices where kind = 'orphan_subscription' and external_id = any($1)", [[...sim.subscriptions.keys()]]);
    expect(n).toBe(101);
  });
});

describe("panel, suspensión, cortesía y borrado", () => {
  let platform: string;
  beforeAll(async () => {
    platform = await db.createUser({ email: "panel-cobro@plataforma.test" });
    await db.admin("insert into private.platform_admins (user_id) values ($1)", [platform]);
    await db.enrollMfa(platform);
  });
  const act = async (id: string, action: string) => db.rpc(platform, "platform_set_subscription", [id, action, "Motivo de prueba", (await local(id)).version, null]);

  test("suspender detiene las mensualidades nuevas y reactivar las reanuda; la pausa ajena se respeta", async () => {
    const { id, sub } = await contracted("canceled", { ended_at: "now()" });
    await act(id, "suspend");
    await syncBusiness(deps(), id, "platform");
    expect(sub.pause_collection).toEqual({ behavior: "void" });
    sim.renew(sub, true);
    expect(sim.invoices.get(sub.latest_invoice)!.status).toBe("void");
    expect(await access(id)).toBe("redeem_only");
    await act(id, "resume");
    await syncBusiness(deps(), id, "platform");
    expect([sub.pause_collection, sub.metadata, await access(id)]).toEqual([null, { business_id: id }, "full"]);

    sub.pause_collection = { behavior: "keep_as_draft" }; // a mano, en Stripe
    await syncBusiness(deps(), id, "platform");
    expect([sub.pause_collection.behavior, await notices(id)]).toEqual(["keep_as_draft", ["collection_paused"]]);
  });

  test("si Stripe no responde al suspender, el acceso ya se cortó y la conciliación termina el trabajo", async () => {
    const { id, sub } = await contracted();
    await act(id, "suspend");
    sim.faults = [{ match: /subscriptions/, kind: "drop", times: 2 }];
    expect((await syncBusiness(deps(), id, "platform")).ok).toBe(false);
    expect([await access(id), sub.pause_collection]).toEqual(["redeem_only", null]);
    await db.admin("update private.billing_accounts set reconcile_at = null where business_id = $1", [id]);
    await reconcile(deps());
    expect(sub.pause_collection).toEqual({ behavior: "void" });
  });

  test("cortesía: no con suscripción viva; después de terminada, ningún aviso viejo la quita", async () => {
    const { id, sub } = await contracted();
    expect(await act(id, "courtesy")).toMatchObject({ code: "billing_managed" });
    sim.end(sub);
    await syncBusiness(deps(), id, "platform");
    expect(await act(id, "courtesy")).toMatchObject({ ok: true });
    await syncBusiness(deps(), id, "reconcile");
    expect([(await local(id)).status, await access(id)]).toEqual(["courtesy", "full"]);
  });

  test("al dar cortesía o suspender se cierra la página de pago abierta", async () => {
    const id = await business();
    const page = sessionOf(await start(id));
    await closeOpenCheckouts(deps(), id);
    expect(sim.sessions.get(page)!.status).toBe("expired");
  });

  test("no se borra un negocio que Stripe sigue cobrando o que puede pagar en este momento", async () => {
    const remove = (id: string) => db.admin("delete from public.businesses where id = $1", [id]);
    const { id, sub } = await contracted();
    await expect(remove(id)).rejects.toThrow("billing_active");
    sim.end(sub);
    await syncBusiness(deps(), id, "platform");
    await remove(id);
    const paying = await business();
    await start(paying);
    await expect(remove(paying)).rejects.toThrow("billing_active");
    await remove(await business());
  });

  test("el panel muestra estado, último aviso y error, y marca pendientes; nadie más puede", async () => {
    const { id, sub } = await contracted();
    await send(await sim.emit("customer.subscription.updated", sub));
    await call("billing_add_notice", { p_business_id: id, p_kind: "refund", p_external_id: `ch_${randomUUID()}` });
    const b = (await db.rpc(platform, "platform_get_business", [id])).business as { billing: Json & { notices: { id: number }[] } };
    expect(b.billing).toMatchObject({ remote_status: "trialing", subscription_id: sub.id, sync_error: null, last_event: { type: "customer.subscription.updated", status: "done" }, notices: [{ kind: "refund" }] });
    const { userId } = await db.createStaff("owner", { businessId: id, branchAccess: false });
    for (const [fn, args] of [["platform_billing_overview", []], ["platform_authorize_billing_sync", [id]], ["platform_resolve_billing_notice", [b.billing.notices[0].id]]] as const) {
      expect(await db.rpc(userId, fn, [...args])).toMatchObject({ ok: false, code: "forbidden" });
      expect(await db.rpc(platform, fn, [...args], "aal1")).toMatchObject({ ok: false, code: "mfa_required" });
      expect(await db.rpc(platform, fn, [...args])).toMatchObject({ ok: true });
    }
    expect(await db.rpc(platform, "platform_authorize_billing_sync", [await business()])).toMatchObject({ code: "billing_none" });
  });
});

describe("dueño", () => {
  const status = (user: string, id: string, aal?: "aal1") => db.rpc(user, "get_billing_status", [id, TERMS, TERMS], aal);
  test("aceptación con versión y fecha antes de pagar; cambia la versión y se pide otra vez", async () => {
    const id = await business();
    const { userId } = await db.createStaff("owner", { businessId: id, branchAccess: false });
    const authorize = (terms = TERMS) => db.rpc(userId, "authorize_billing", [id, "checkout", terms, terms]);
    expect(await status(userId, id)).toMatchObject({ ok: true, terms_accepted_at: null, block: null, has_customer: false });
    expect(await authorize()).toMatchObject({ code: "terms_required" });
    for (let i = 0; i < 2; i += 1) expect(await db.rpc(userId, "accept_platform_terms", [id, TERMS, TERMS])).toEqual({ ok: true });
    expect(await db.admin("select terms_version, privacy_version, accepted_at is not null as dated from private.legal_acceptances where user_id = $1", [userId])).toEqual([{ terms_version: TERMS, privacy_version: TERMS, dated: true }]);
    expect(await authorize()).toEqual({ ok: true });
    expect(await authorize("2027-06-01")).toMatchObject({ code: "terms_required" });
    // La de otra persona dueña no sirve.
    const second = await db.createStaff("owner", { businessId: id, branchAccess: false });
    expect(await db.rpc(second.userId, "authorize_billing", [id, "checkout", TERMS, TERMS])).toMatchObject({ code: "terms_required" });
  });

  test("ni admin, ni dueño sin segundo paso, ni dueño de otro negocio", async () => {
    const id = await business();
    const owner = (await db.createStaff("owner", { businessId: id, branchAccess: false })).userId;
    const admin = (await db.createStaff("admin", { businessId: id, branchAccess: false })).userId;
    const foreign = (await db.createStaff("owner")).userId;
    for (const [user, aal] of [[owner, "aal1"], [admin, undefined], [foreign, undefined]] as const) {
      expect(await db.rpc(user, "get_billing_status", [id, TERMS, TERMS], aal)).toEqual({ ok: false, code: "forbidden" });
      expect(await db.rpc(user, "accept_platform_terms", [id, TERMS, TERMS], aal)).toMatchObject({ code: "forbidden" });
      expect(await db.rpc(user, "set_business_privacy", [id, "Otro", null, null], aal)).toMatchObject({ code: "forbidden" });
      for (const action of ["checkout", "portal", "refresh"]) expect(await db.rpc(user, "authorize_billing", [id, action, TERMS, TERMS], aal)).toMatchObject({ code: "forbidden" });
    }
  });

  test("límite de intentos por negocio", async () => {
    const id = await business();
    const { userId } = await db.createStaff("owner", { businessId: id, branchAccess: false });
    for (let i = 0; i < 20; i += 1) expect(await db.rpc(userId, "authorize_billing", [id, "portal", TERMS, TERMS])).toEqual({ ok: true });
    expect(await db.rpc(userId, "authorize_billing", [id, "portal", TERMS, TERMS])).toEqual({ ok: false, code: "rate_limited" });
  });

  test("privacidad: el dueño corrige sus datos en cualquier estado y no cambia nada más", async () => {
    for (const [state, at] of [["trial", { trial_ends_at: "now() - interval '10 days'" }], ["trial", { trial_ends_at: "now() - interval '200 days'" }], ["courtesy", { suspended_at: "now()" }], ["courtesy", {}]] as const) {
      const id = await business(state, at);
      const { userId } = await db.createStaff("owner", { businessId: id, branchAccess: false });
      const [before] = await db.admin<Json>("select * from public.businesses where id = $1", [id]);
      expect(await db.rpc(userId, "set_business_privacy", [id, " Ana Ruiz ", "Calle 1", "Datos@Sol.test"])).toEqual({ ok: true });
      const [after] = await db.admin<Json>("select * from public.businesses where id = $1", [id]);
      const changed = Object.keys(after).filter((k) => String(after[k]) !== String(before[k]) && k !== "updated_at");
      expect(changed.sort()).toEqual(["privacy_address", "privacy_email", "privacy_responsible"]);
      expect(after).toMatchObject({ privacy_responsible: "Ana Ruiz", privacy_email: "datos@sol.test" });
      expect(await db.rpc(userId, "set_business_privacy", [id, "<b>", "Calle 1", "a@b.test"])).toMatchObject({ code: "invalid_request" });
      await db.admin("update public.businesses set customer_enrollment_open = true where id = $1", [id]);
      expect(await db.rpc(userId, "set_business_privacy", [id, "Ana Ruiz", "", "a@b.test"])).toMatchObject({ code: "privacy_incomplete" });
    }
  });

  test("elegibilidad: por cuenta, por buzón o por ser dueño con prueba; no dice con qué negocio", async () => {
    const ask = async (email: string) => { const u = await db.createUser({ email }); return [u, await db.rpc(u, "get_my_signup_eligibility", [])] as const; };
    const mail = `ana${randomUUID().slice(0, 6)}`;
    const [user, fresh] = await ask(`${mail}@correo.test`);
    expect(fresh).toEqual({ ok: true, trial_used: false });
    await db.admin("insert into private.business_signups (user_id, email_hash, request_hash, terms_version, privacy_version) values ($1, private.signup_email_hash($2), 'x', '2026-12-30', '2026-12-30')", [randomUUID(), `${mail}@correo.test`]);
    expect(await db.rpc(user, "get_my_signup_eligibility", [])).toEqual({ ok: true, trial_used: true });
    expect((await ask(`${mail}+otra@correo.test`))[1]).toEqual({ ok: true, trial_used: true });
    const { userId } = await db.createStaff("owner", { businessId: await business(), branchAccess: false });
    expect(await db.rpc(userId, "get_my_signup_eligibility", [])).toEqual({ ok: true, trial_used: true });
    const unverified = await db.createUser({ email: "sin@correo.test", verified: false });
    expect(await db.rpc(unverified, "get_my_signup_eligibility", [])).toEqual({ ok: false, code: "email_unverified" });
  });
});

describe("permisos", () => {
  // La API de Supabase carga `safeupdate`: un UPDATE o DELETE sin WHERE falla ahí, aunque aquí y en psql funcione.
  test("ninguna función escribe sin WHERE", async () => {
    const rows = await db.admin<{ fn: string; src: string }>("select p.oid::regprocedure::text as fn, p.prosrc as src from pg_proc p where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace)");
    const bad = rows.flatMap(({ fn, src }) => src.replace(/--.*$/gm, "").split(";").filter((s) => /\b(update\s+[\w.]+(\s+\w+)?\s+set|delete\s+from)\b/i.test(s) && !/\bwhere\b/i.test(s)).map(() => fn));
    expect(bad).toEqual([]);
  });

  test("las RPC billing_* son solo del servidor y las tablas no se leen por la API", async () => {
    const rows = await db.admin<{ fn: string; anon: boolean; auth: boolean; service: boolean }>(`
      select p.oid::regprocedure::text as fn, has_function_privilege('anon', p.oid, 'execute') as anon, has_function_privilege('authenticated', p.oid, 'execute') as auth, has_function_privilege('service_role', p.oid, 'execute') as service
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname like 'billing\\_%'`);
    expect(rows).toHaveLength(14);
    for (const r of rows) expect(r).toMatchObject({ anon: false, auth: false, service: true });
    for (const table of ["billing_accounts", "billing_events", "billing_notices", "billing_reconciliation", "legal_acceptances"]) {
      expect(await db.admin("select relrowsecurity from pg_class where oid = $1::regclass", [`private.${table}`])).toEqual([{ relrowsecurity: true }]);
      await expect(db.service(`select * from private.${table}`)).rejects.toThrow(/permission denied/);
      const u = await db.createUser({ email: `${randomUUID()}@correo.test` });
      await expect(db.as(u, `select * from private.${table}`)).rejects.toThrow(/permission denied/);
    }
  });

  test("la base descarta un número de consulta viejo y uno que nunca se dio", async () => {
    const { id, sub } = await contracted();
    const apply = (ticket: number, status: string) => call("billing_apply_sync", { p_business_id: id, p_ticket: ticket, p_source: "webhook", p_event_id: null, p_remote_status: status, p_subscription_id: sub.id,
      p_status: status, p_current_period_end: new Date().toISOString(), p_cancel_at_period_end: false, p_past_due_since: null, p_ended_at: null, p_first_charge_at: null });
    const a = (await call("billing_begin_sync", { p_business_id: id })).ticket as number;
    const b = (await call("billing_begin_sync", { p_business_id: id })).ticket as number;
    expect(await apply(b, "canceled")).toMatchObject({ ok: true, changed: true });
    expect(await apply(a, "active")).toEqual({ ok: true, changed: false, stale: true });
    expect(await apply(b + 1, "active")).toMatchObject({ code: "invalid_request" });
    expect((await local(id)).status).toBe("canceled");
  });
});

