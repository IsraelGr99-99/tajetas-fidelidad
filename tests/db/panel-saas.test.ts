import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { type Aal, IDS, type Json, TestDb } from "./harness";

/** ADR-047: portada, lista con uso, bitácora y estado del servicio. Lo que cuenta la portada es lo que devuelve su filtro. */
let db: TestDb;
let admin: string;
let ownerWithMfa: string;

const DAY = 86_400_000;
const STATES = ["trial", "grace", "redeem_only", "closed", "active", "cancel_scheduled", "past_due", "suspended", "courtesy"];
const slug = () => `e4p-${randomUUID().slice(0, 8)}`;

async function platformAdmin(opts: { mfa?: boolean; active?: boolean; email?: string } = {}) {
  const id = await db.createUser({ email: opts.email ?? `plataforma-${randomUUID().slice(0, 8)}@plataforma.test` });
  await db.admin("insert into private.platform_admins (user_id, active) values ($1, $2)", [id, opts.active ?? true]);
  if (opts.mfa ?? true) await db.enrollMfa(id);
  return id;
}

type Setup = {
  name?: string; age?: string; demo?: boolean; owner?: "ok" | "no_mfa" | "none" | "invited"; published?: boolean; customers?: number;
  sub?: [string, Record<string, string>?]; ext?: boolean; noSubscription?: boolean;
};
/** Negocio sano por omisión: activo, con dueño, programa publicado y un cliente. Cada prueba cambia solo lo que mide. */
async function make(s: Setup = {}): Promise<string> {
  const [{ id }] = await db.admin<{ id: string }>(
    `insert into public.businesses (slug, name, is_demo, created_at) values ($1, $2, $3, ${s.age ?? "now() - interval '60 days'"}) returning id`, [slug(), s.name ?? "Negocio de prueba", s.demo ?? false]);
  await db.admin("insert into public.branches (business_id, slug, name) values ($1, 'principal', 'Centro')", [id]);
  const [{ id: campaign }] = await db.admin<{ id: string }>("insert into public.campaigns (business_id, name) values ($1, 'Programa') returning id", [id]);
  await db.admin("insert into public.campaign_versions (campaign_id, business_id, version, name, reward_description, stamps_required, stamp_conditions) values ($1, $2, 1, 'Programa', 'Un corte', 8, $3)",
    [campaign, id, s.published === false ? null : "Cada corte"]);
  const owner = s.owner ?? "ok";
  if (owner === "ok" || owner === "no_mfa") {
    const user = owner === "ok" ? ownerWithMfa : await db.createUser({ email: `${randomUUID()}@correo.test` });
    await db.admin("insert into public.staff_members (business_id, user_id, role, display_name) values ($1, $2, 'owner', 'Dueña')", [id, user]);
  }
  if (owner === "invited") await db.admin("insert into public.staff_invitations (business_id, email, display_name, role) values ($1, $2, 'Dueña', 'owner')", [id, `${randomUUID()}@correo.test`]);
  for (let i = 0; i < (s.customers ?? 1); i += 1) await customer(id);
  if (!s.noSubscription) await db.setSubscription(id, ...(s.sub ?? ["active", { current_period_end: "now() + interval '20 days'" }] as const));
  if (s.ext) await db.admin("update private.subscriptions set external_customer_id = $2, external_subscription_id = $3 where business_id = $1", [id, `cus_${randomUUID()}`, `sub_${randomUUID()}`]);
  return id;
}
async function customer(business: string) {
  const [{ id }] = await db.admin<{ id: string }>(
    `insert into public.customers (business_id, contact_channel, contact_email, display_name, verified_at, privacy_version, privacy_accepted_at)
     values ($1, 'email', $2, 'Nombre Secreto', now(), '2026-10-23', now()) returning id`, [business, `secreto-${randomUUID()}@correo.test`]);
  const [{ id: card }] = await db.admin<{ id: string }>("insert into public.loyalty_cards (business_id, customer_id) values ($1, $2) returning id", [business, id]);
  return { id, card };
}
async function earn(business: string, stamps: number, at = "now()") {
  const c = await customer(business);
  const [{ id }] = await db.admin<{ id: string }>(
    `insert into public.ledger_events (business_id, branch_id, card_id, customer_id, campaign_version_id, actor_staff_id, event_type, stamps_delta, idempotency_key, source, occurred_at)
     select $1, (select id from public.branches where business_id = $1 limit 1), $2, $3, (select id from public.campaign_versions where business_id = $1 limit 1),
       (select id from public.staff_members where business_id = $1 limit 1), 'earn', $4, $5, 'system', ${at} returning id`, [business, c.card, c.id, stamps, `t-${randomUUID()}`]);
  return { ...c, event: id };
}
const reverse = (business: string, e: { id: string; card: string; event: string }, stamps: number) => db.admin(
  `insert into public.ledger_events (business_id, card_id, customer_id, event_type, stamps_delta, related_event_id, reason, idempotency_key, source)
   values ($1, $2, $3, 'reverse', $4, $5, 'Se marcó de más', $6, 'system')`, [business, e.card, e.id, -stamps, e.event, `t-${randomUUID()}`]);

type Home = { numbers: { total: number; demo: number; states: Record<string, number>; signups: { d7: number; d30: number }; trials: Record<string, number> };
  attention: { total: number; reasons: Record<string, number>; items: { id: string; reason: string; due: string; detail: string | null; others: string[] }[] }; orphan_notices: number; orphan_events: number };
const home = async () => (await db.rpc(admin, "platform_home", [])) as unknown as Home & Json;
const list = async (o: { q?: string; state?: string; filter?: string; sort?: string; limit?: number; offset?: number } = {}) =>
  (await db.rpc(admin, "platform_search_businesses", [o.q ?? null, o.state ?? null, o.filter ?? null, o.sort ?? "newest", o.limit ?? 50, o.offset ?? 0])) as Json & { total: number; businesses: (Json & { id: string; usage: Json })[] };
const reasons = async (id: string) => ((await db.rpc(admin, "platform_get_business", [id])).business as { attention: { reason: string; detail: string | null }[] }).attention;

beforeAll(async () => {
  db = await TestDb.create();
  admin = await platformAdmin({ email: "israel@plataforma.test" });
  ownerWithMfa = await db.createUser({ email: "duena-sana@correo.test" });
  await db.enrollMfa(ownerWithMfa);
});
afterAll(async () => { await db?.close(); });
beforeEach(async () => { await db.admin("delete from private.rate_limit_hits"); });

const CALLS: [string, unknown[]][] = [["platform_home", []], ["platform_search_businesses", [null, null, null, "newest", 20, 0]], ["platform_service_status", []], ["platform_audit_log", ["all"]]];

describe("quién puede consultar", () => {
  test("anon, clientes, personal, dueños y administradores sin segundo paso o inactivos: nadie recibe datos", async () => {
    const people: [string, string, Aal, string][] = [
      ["cliente", (await db.createCustomer()).userId, "aal2", "forbidden"],
      ["barista", (await db.createStaff("barista")).userId, "aal1", "forbidden"],
      ["dueño con segundo paso", (await db.createStaff("owner")).userId, "aal2", "forbidden"],
      ["dueño sin segundo paso", (await db.createStaff("owner", { mfa: false })).userId, "aal1", "forbidden"],
      ["administrador sin confirmar", await platformAdmin(), "aal1", "mfa_required"],
      ["administrador sin factor", await platformAdmin({ mfa: false }), "aal2", "mfa_required"],
      ["administrador inactivo", await platformAdmin({ active: false }), "aal2", "forbidden"],
    ];
    for (const [who, user, aal, code] of people) for (const [fn, args] of CALLS) expect({ who, fn, r: await db.rpc(user, fn, args, aal) }).toEqual({ who, fn, r: { ok: false, code } });
    for (const [fn, args] of CALLS) {
      await expect(db.rpc(null, fn, args)).rejects.toThrow(/permission denied/);
      await expect(db.service(`select public.${fn}()`)).rejects.toThrow(/permission denied/);
    }
  });

  test("las reglas internas no se ejecutan desde la API", async () => {
    for (const call of ["platform_attention(null)", "platform_filter_matches('demo')", `platform_usage_json('${IDS.business}')`, "audit_platform_read('platform.home')"])
      await expect(db.as(admin, `select * from private.${call}`, [], "aal2")).rejects.toThrow(/permission denied/);
  });

  test("una sesión cerrada deja de servir aunque el token siga vigente", async () => {
    const other = await platformAdmin();
    expect(await db.rpc(other, "platform_home", [])).toMatchObject({ ok: true });
    await db.admin("delete from auth.sessions where user_id = $1", [other]);
    expect(await db.rpc(other, "platform_home", [])).toEqual({ ok: false, code: "mfa_required" });
  });

  test("tiene límite de frecuencia y recargar no llena la bitácora", async () => {
    const other = await platformAdmin();
    const codes = new Set<unknown>();
    for (let i = 0; i < 245; i += 1) codes.add((await db.rpc(other, "platform_service_status", [])).code ?? "ok");
    expect(codes).toEqual(new Set(["ok", "rate_limited"]));
    const [{ n }] = await db.admin<{ n: number }>("select count(*)::int n from public.audit_log where actor_user_id = $1 and action = 'platform.service_view' and outcome = 'success'", [other]);
    expect(n).toBeGreaterThanOrEqual(1);
    expect(n).toBeLessThanOrEqual(2); // dos solo si la prueba cruza una ventana de 10 minutos
  }, 60_000);
});

describe("los números cuadran", () => {
  test("cada negocio cae en un solo estado, la suma es el total y cada número abre una lista igual de larga", async () => {
    const ago = (n: string) => `now() - interval '${n}'`;
    const inn = (n: string) => `now() + interval '${n}'`;
    const cases: [string, Setup][] = [
      ["trial", { sub: ["trial", { trial_ends_at: inn("10 days") }] }],
      ["grace", { sub: ["trial", { trial_ends_at: ago("2 days") }] }],
      ["grace", { sub: ["past_due", { past_due_since: ago("3 days"), current_period_end: inn("5 days") }], ext: true }],
      ["redeem_only", { sub: ["past_due", { past_due_since: ago("9 days"), current_period_end: inn("5 days") }], ext: true }],
      ["redeem_only", { sub: ["canceled", { ended_at: ago("2 days"), trial_ends_at: ago("40 days") }], ext: true }],
      ["closed", { sub: ["trial", { trial_ends_at: ago("90 days") }] }],
      ["closed", { noSubscription: true }],
      ["active", { sub: ["active", { current_period_end: inn("9 days"), trial_ends_at: ago("5 days") }], ext: true }],
      ["cancel_scheduled", { sub: ["active", { current_period_end: inn("9 days"), cancel_at_period_end: "true" }], ext: true }],
      ["suspended", { sub: ["active", { current_period_end: inn("9 days"), suspended_at: ago("1 day") }] }],
      ["courtesy", { sub: ["courtesy", { trial_ends_at: ago("5 days") }] }],
      ["courtesy", { demo: true, sub: ["courtesy"] }],
    ];
    const before = (await home()).numbers;
    const ids: [string, string][] = [];
    for (const [state, setup] of cases) ids.push([state, await make(setup)]);
    const { numbers: n, attention } = await home();
    for (const state of STATES) {
      const mine = ids.filter(([s]) => s === state).map(([, id]) => id);
      const got = await list({ state });
      expect({ state, n: (n.states[state] ?? 0) - (before.states[state] ?? 0) }).toEqual({ state, n: mine.length });
      expect({ state, total: got.total }).toEqual({ state, total: n.states[state] ?? 0 });
      expect(got.businesses.map((b) => b.id)).toEqual(expect.arrayContaining(mine));
    }
    expect(Object.values(n.states).reduce((a, b) => a + b, 0)).toBe(n.total);
    const [{ total }] = await db.admin<{ total: number }>("select count(*)::int as total from public.businesses");
    expect(n.total).toBe(total);
    expect((await list()).total).toBe(total);

    const pairs: [string, number][] = [["demo", n.demo], ["signup:7", n.signups.d7], ["signup:30", n.signups.d30], ["attention", attention.total],
      ...Object.entries(n.trials).map(([k, v]): [string, number] => [`trial:${k}`, v]), ...Object.entries(attention.reasons).map(([k, v]): [string, number] => [`attention:${k}`, v])];
    for (const [filter, expected] of pairs) expect({ filter, total: (await list({ filter })).total }).toEqual({ filter, total: expected });
    expect((await list({ filter: "usage:active" })).total + (await list({ filter: "usage:idle" })).total).toBe(total);
    expect(n.trials.contracted - before.trials.contracted).toBe(2); // activa y cancelada; la que venció sin contratar no
  });

  test("pruebas: contratar y cancelar después sigue contando; la cortesía no cuenta como contratada", async () => {
    const outcome = async (id: string) => (await db.admin<{ o: string | null }>("select private.trial_outcome(s, now()) as o from private.subscriptions s where business_id = $1", [id]))[0].o;
    expect(await outcome(await make({ sub: ["trial", { trial_ends_at: "now() + interval '1 second'" }] }))).toBe("running");
    expect(await outcome(await make({ sub: ["trial", { trial_ends_at: "now() - interval '1 second'" }] }))).toBe("lost");
    expect(await outcome(await make({ sub: ["canceled", { ended_at: "now()", trial_ends_at: "now()" }], ext: true }))).toBe("contracted");
    expect(await outcome(await make({ sub: ["courtesy", { trial_ends_at: "now()" }] }))).toBe("other");
    expect(await outcome(await make({ sub: ["courtesy"] }))).toBeNull();
  });

  test("el día empieza a medianoche del centro de México, no de UTC", async () => {
    const start = async (days: number, at: string) => (await db.admin<{ t: Date }>("select private.mx_day_start($1, $2::timestamptz) as t", [days, at]))[0].t.toISOString();
    expect(await start(0, "2027-01-01T05:59:59Z")).toBe("2026-12-31T06:00:00.000Z"); // en México todavía es 31
    expect(await start(0, "2027-01-01T06:00:00Z")).toBe("2027-01-01T06:00:00.000Z");
    expect(await start(6, "2027-03-02T12:00:00Z")).toBe("2027-02-24T06:00:00.000Z"); // cruza fin de mes
    for (const zone of ["UTC", "Asia/Tokyo"]) {
      await db.admin(`set time zone '${zone}'`);
      expect(await start(29, "2027-01-01T05:59:59Z")).toBe("2026-12-02T06:00:00.000Z");
    }
    await db.admin("set time zone default");
  });

  test("altas de 7 y 30 días: entra el primer instante del día y no el anterior", async () => {
    // Referencia independiente de la función: el centro de México no tiene horario de verano, siempre es UTC-6.
    const [{ now }] = await db.admin<{ now: Date }>("select now()");
    const today = Math.floor((now.getTime() - 6 * 3_600_000) / DAY) * DAY + 6 * 3_600_000;
    const at = (ms: number) => `'${new Date(ms).toISOString()}'::timestamptz`;
    const edges = { inside7: await make({ age: at(today - 6 * DAY) }), outside7: await make({ age: at(today - 6 * DAY - 1) }), inside30: await make({ age: at(today - 29 * DAY) }), outside30: await make({ age: at(today - 29 * DAY - 1) }) };
    const has = async (filter: string) => { const found = (await list({ filter })).businesses.map((b) => b.id); return Object.entries(edges).filter(([, id]) => found.includes(id)).map(([k]) => k); };
    expect(await has("signup:7")).toEqual(["inside7"]);
    expect(await has("signup:30")).toEqual(["inside7", "outside7", "inside30"]);
  });
});

describe("necesitan atención", () => {
  const ago = (n: string) => `now() - interval '${n}'`;
  const inn = (n: string) => `now() + interval '${n}'`;
  test("un negocio sano no aparece", async () => expect(await reasons(await make())).toEqual([]));

  test.each<[string, Setup, string[]]>([
    ["pago vencido con gracia", { sub: ["past_due", { past_due_since: ago("6 days"), current_period_end: inn("9 days") }] }, ["payment_overdue"]],
    ["pago vencido, ya solo canje", { sub: ["past_due", { past_due_since: ago("8 days"), current_period_end: inn("9 days") }] }, ["payment_overdue"]],
    ["pago vencido hace meses: ya está cerrado", { sub: ["past_due", { past_due_since: ago("70 days"), current_period_end: inn("9 days") }] }, []],
    ["pago vencido y suspendido: ya se decidió", { sub: ["past_due", { past_due_since: ago("2 days"), suspended_at: ago("1 day"), current_period_end: inn("9 days") }] }, []],
    ["prueba que termina en 7 días", { sub: ["trial", { trial_ends_at: inn("7 days") }] }, ["trial_ending"]],
    ["prueba que termina en más de 7 días", { sub: ["trial", { trial_ends_at: inn("7 days 1 minute") }] }, []],
    ["prueba terminada, en gracia", { sub: ["trial", { trial_ends_at: ago("1 minute") }] }, ["trial_ended"]],
    ["prueba terminada, ya sin gracia", { sub: ["trial", { trial_ends_at: ago("7 days") }] }, []],
    ["contrató durante la prueba", { sub: ["active", { trial_ends_at: inn("2 days"), current_period_end: inn("2 days") }], ext: true }, []],
    ["sin dueño ni invitación, recién creado", { age: "now()", owner: "none" }, ["owner_access"]],
    ["invitación de ayer", { age: ago("1 day"), owner: "invited" }, []],
    ["invitación de hace 4 días", { age: ago("4 days"), owner: "invited" }, ["owner_access"]],
    ["dueño sin segundo paso", { owner: "no_mfa" }, ["owner_access"]],
    ["sin programa publicado", { age: ago("3 days"), published: false, customers: 0 }, ["no_program"]],
    ["sin programa, pero es de ayer", { age: ago("1 day"), published: false, customers: 0 }, []],
    ["con programa y sin clientes tras 7 días", { age: ago("7 days"), customers: 0 }, ["no_customers"]],
    ["con programa y sin clientes, 6 días", { age: ago("6 days"), customers: 0 }, []],
    ["demostración sin nada", { demo: true, owner: "none", published: false, customers: 0 }, []],
    ["cerrado sin nada", { sub: ["trial", { trial_ends_at: ago("90 days") }], owner: "none", published: false, customers: 0 }, []],
  ])("%s", async (_, setup, expected) => expect((await reasons(await make(setup))).map((r) => r.reason)).toEqual(expected));

  test("cobro: contracargo antes que reembolso, avisos fallidos y lo que deja de contar", async () => {
    const id = await make();
    const notice = (kind: string) => db.admin("insert into private.billing_notices (business_id, kind, external_id) values ($1, $2, $3)", [id, kind, randomUUID()]);
    await notice("refund");
    await notice("dispute");
    const event = (status: string, at: string, business: string | null = id) => db.admin(`insert into private.billing_events (event_id, type, livemode, business_id, status, received_at) values ($1, 'invoice.paid', false, $2, $3, ${at})`, [randomUUID(), business, status]);
    for (const [status, at] of [["pending", "now()"], ["done", ago("2 hours")], ["failed", ago("31 days")]]) await event(status, at);
    expect((await reasons(id)).map((r) => r.reason)).toEqual(["dispute", "billing_notice"]);
    await event("pending", ago("2 hours"));
    expect((await reasons(id)).map((r) => r.reason)).toEqual(["dispute", "billing_notice", "billing_error"]);
    await db.admin("update private.billing_notices set resolved_at = now() where business_id = $1", [id]);
    expect((await reasons(id)).map((r) => r.reason)).toEqual(["billing_error"]);

    const before = await home();
    await event("failed", "now()", null);
    await db.admin("insert into private.billing_notices (kind, external_id) values ('orphan_subscription', $1)", [randomUUID()]);
    const after = await home();
    expect([after.orphan_events - before.orphan_events, after.orphan_notices - before.orphan_notices]).toEqual([1, 1]);
    expect(after.attention.total).toBe(before.attention.total);
    const service = await db.rpc(admin, "platform_service_status", []) as { failed_events: Json[] };
    expect(service.failed_events.map((e) => e.status)).toEqual(expect.arrayContaining(["pending", "failed"]));
    expect(service.failed_events).toEqual(expect.arrayContaining([expect.objectContaining({ business_id: null }), expect.objectContaining({ business_id: id })]));
  });

  test("por urgencia: primero el pago con menos gracia, y un negocio con varios motivos sale una vez", async () => {
    const soon = await make({ sub: ["past_due", { past_due_since: ago("6 days 20 hours"), current_period_end: inn("9 days") }], customers: 0 });
    const later = await make({ sub: ["past_due", { past_due_since: ago("1 hour"), current_period_end: inn("9 days") }] });
    const { items, total } = (await home()).attention;
    const order = items.map((i) => i.id);
    expect(order.indexOf(soon)).toBeGreaterThanOrEqual(0);
    expect(order.indexOf(later)).toBeGreaterThan(order.indexOf(soon));
    expect(order.filter((id) => id === soon)).toHaveLength(1);
    expect(items.find((i) => i.id === soon)).toMatchObject({ reason: "payment_overdue", detail: "grace", others: ["no_customers"] });
    expect(items.length).toBeLessThanOrEqual(10);
    expect(total).toBe((await list({ filter: "attention" })).total);
  });
});

describe("uso", () => {
  test("cuenta sellos y canjes de 30 días sin lo anulado, y nunca datos de clientes", async () => {
    const id = await make({ name: "Con uso", customers: 0 });
    await earn(id, 3);
    await earn(id, 2, "private.mx_day_start(29, now())");
    await earn(id, 5, "private.mx_day_start(29, now()) - interval '1 second'");
    await reverse(id, await earn(id, 4), 4);
    const [row] = (await list({ q: "con uso" })).businesses;
    expect(row.usage).toMatchObject({ customers: 4, stamps_30d: 5, redeems_30d: 0 });
    expect(Date.parse(row.usage.last_activity_at as string)).toBeGreaterThan(Date.now() - DAY);
    expect(Object.keys(row).sort()).toEqual(["attention", "created_at", "enrollment_open", "has_owner", "id", "is_demo", "name", "slug", "subscription", "usage"]);
    expect((await db.rpc(admin, "platform_get_business", [id])).business).toMatchObject({ usage: row.usage });
    const seen = JSON.stringify([await list({ q: "con uso" }), await home(), await db.rpc(admin, "platform_get_business", [id])]);
    expect(seen).not.toMatch(/secreto|contact_|public_serial/i);
  });

  test("orden, filtros y paginación estables; valores desconocidos se rechazan", async () => {
    const tag = randomUUID().slice(0, 6);
    const none = await make({ name: `Orden ${tag} A`, customers: 0 });
    const old = await make({ name: `Orden ${tag} B`, customers: 3 });
    const busy = await make({ name: `Orden ${tag} C`, customers: 0 });
    await earn(old, 1, "now() - interval '45 days'");
    await earn(busy, 9);
    const order = async (sort: string) => (await list({ q: `orden ${tag}`, sort })).businesses.map((b) => b.id);
    expect(await order("customers")).toEqual([old, busy, none]);
    expect((await order("stamps"))[0]).toBe(busy);
    expect(await order("recent_activity")).toEqual([busy, old, none]);
    expect(await order("idle_first")).toEqual([none, old, busy]);
    expect((await list({ q: tag, filter: "usage:idle" })).businesses.map((b) => b.id).sort()).toEqual([none, old].sort());
    const pages = [await list({ q: tag, sort: "customers", limit: 2 }), await list({ q: tag, sort: "customers", limit: 2, offset: 2 })];
    expect(pages.map((p) => p.total)).toEqual([3, 3]);
    expect(pages.flatMap((p) => p.businesses.map((b) => b.id))).toEqual([old, busy, none]);
    for (const bad of [{ state: "x" }, { filter: "attention:x" }, { filter: "" }, { sort: "name; drop" }]) expect(await list(bad)).toEqual({ ok: false, code: "invalid_request" });
  });

  test("encuentra por correo del dueño y ese correo no queda en la bitácora", async () => {
    const id = await make();
    expect((await list({ q: "duena-sana@" })).businesses.map((b) => b.id)).toContain(id);
    expect(await db.admin("select 1 from public.audit_log where action = 'platform.business_list' and details::text ilike '%duena%'")).toEqual([]);
  });
});

describe("bitácora", () => {
  type Entry = { id: number; action: string; outcome: string; actor: string; actor_email: string | null; business_id: string | null; business_name: string | null; reason: string | null; details: Json; subject: string | null };
  const log = async (o: { kind?: string; actor?: string; business?: string; from?: string; to?: string; before?: number; limit?: number } = {}) =>
    (await db.rpc(admin, "platform_audit_log", [o.kind ?? "changes", o.actor ?? null, o.business ?? null, o.from ?? null, o.to ?? null, o.before ?? null, o.limit ?? 30])) as Json & { entries: Entry[]; has_more: boolean };

  test("quién, qué, sobre qué negocio y por qué; las consultas y los rechazos van aparte", async () => {
    const id = await make({ name: "Bitácora Sol", sub: ["trial", { trial_ends_at: "now() + interval '9 days'" }] });
    const outsider = await db.createCustomer({ email: "clienta.final@correo.test" });
    await db.rpc(admin, "platform_get_business", [id]);
    expect(await db.rpc(admin, "platform_set_subscription", [id, "extend_trial", "Pidió una semana más", 1, 7])).toMatchObject({ ok: true });
    await db.rpc(outsider.userId, "platform_set_subscription", [id, "courtesy", "Quiero gratis", 1, null]);

    expect((await log({ business: "bitacora sol" })).entries).toEqual([expect.objectContaining({
      action: "platform.subscription_set", outcome: "success", actor: "admin", actor_email: "israel@plataforma.test", business_id: id, business_name: "Bitácora Sol", reason: "Pidió una semana más",
      details: expect.objectContaining({ action: "extend_trial", days: 7 }) })]);
    expect((await log({ kind: "views", business: "bitacora sol" })).entries.map((e) => e.action)).toEqual(["platform.business_view"]);
    const denied = (await log({ kind: "denied" })).entries.filter((e) => e.actor === "outsider");
    expect(denied.length).toBeGreaterThan(0);
    expect(JSON.stringify(await log({ kind: "all", limit: 100 }))).not.toContain("clienta.final");
  });

  test("solo muestra acciones de la plataforma y solo detalles de la lista cerrada", async () => {
    await db.admin("insert into public.audit_log (action, outcome, details) values ('ledger.earn', 'success', '{}'), ('platform.futura', 'success', '{\"correo\":\"x@y.test\",\"days\":3}')");
    const entries = (await log({ kind: "all", limit: 100 })).entries;
    expect(entries.every((e) => e.action.startsWith("platform."))).toBe(true);
    expect(entries.find((e) => e.action === "platform.futura")).toMatchObject({ actor: "system", details: { days: 3 } });
  });

  test("pagina sin repetir ni saltar aunque lleguen renglones nuevos", async () => {
    const row = (n: number) => db.admin("insert into public.audit_log (actor_user_id, action, outcome, details) values ($1, 'platform.paginas', 'success', jsonb_build_object('days', $2::int))", [admin, n]);
    for (let i = 1; i <= 5; i += 1) await row(i);
    const first = await log({ kind: "platform.paginas", limit: 2 });
    await row(6);
    const second = await log({ kind: "platform.paginas", limit: 2, before: first.entries[1].id });
    const third = await log({ kind: "platform.paginas", limit: 2, before: second.entries[1].id });
    expect([first, second, third].map((p) => p.entries.map((e) => e.details.days))).toEqual([[5, 4], [3, 2], [1]]);
    expect([first, second, third].map((p) => p.has_more)).toEqual([true, true, false]);
  });

  test("fechas en días del centro de México, por persona, y filtros inválidos", async () => {
    const other = await platformAdmin();
    for (const at of ["2026-05-01T05:59:59Z", "2026-05-01T06:00:00Z", "2026-05-02T05:59:59Z", "2026-05-02T06:00:00Z"])
      await db.admin("insert into public.audit_log (actor_user_id, action, outcome, created_at) values ($1, 'platform.dias', 'success', $2)", [other, at]);
    const got = (await log({ kind: "platform.dias", from: "2026-05-01", to: "2026-05-01", actor: other })).entries as unknown as { at: string }[];
    expect(got.map((e) => new Date(e.at).toISOString())).toEqual(["2026-05-02T05:59:59.000Z", "2026-05-01T06:00:00.000Z"]);
    expect((await log({ kind: "platform.dias", actor: admin })).entries).toEqual([]);
    expect(await log({ from: "2026-05-02", to: "2026-05-01" })).toEqual({ ok: false, code: "invalid_request" });
    expect(await log({ kind: "ledger.earn" })).toEqual({ ok: false, code: "invalid_request" });
  });

  test("consultarla no cambia ningún renglón", async () => {
    const mark = async () => (await db.admin<{ s: string }>("select md5(string_agg(a::text, '|' order by id)) as s from public.audit_log a where action <> 'platform.audit_view'"))[0].s;
    const before = await mark();
    await log({ kind: "all" });
    expect(await mark()).toBe(before);
  });
});
