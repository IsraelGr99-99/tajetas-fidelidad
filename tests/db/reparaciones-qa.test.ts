import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { IDS, type Json, TestDb, idemKey, randomHash } from "./harness";

/** ADR-045: teléfono perdido, regla pública, sucursales repetidas, cumpleaños, espera y búsqueda por correo del dueño. */
const MIGRATION = "20270106100000_reparaciones_qa.sql";
const NEW = "2026-12-31";
const OLD = "2026-10-26";
const SLUG = "negocio-ejemplo";
let db: TestDb;
let admin: string;
let owner: { userId: string; staffId: string };

beforeAll(async () => {
  db = await TestDb.create();
  admin = await platformAdmin();
  owner = await db.createStaff("owner");
});
afterAll(async () => { await db?.close(); });
beforeEach(async () => { await db.admin("delete from private.rate_limit_hits"); });

async function platformAdmin() {
  const id = await db.createUser({ email: `plataforma-${randomUUID().slice(0, 8)}@iautomexa.test` });
  await db.admin("insert into private.platform_admins (user_id) values ($1)", [id]);
  await db.enrollMfa(id);
  return id;
}
async function otherBusiness(name = "Otro negocio") {
  const [{ id }] = await db.admin<{ id: string }>("insert into public.businesses (slug, name) values ($1, $2) returning id", [`otro-${randomUUID().slice(0, 8)}`, name]);
  await db.admin("insert into public.branches (business_id, slug, name) values ($1, 'principal', 'Centro')", [id]);
  await db.setSubscription(id);
  return id;
}
const email = async (userId: string) => (await db.admin<{ email: string }>("select email from auth.users where id = $1", [userId]))[0].email;

describe("segundo paso: la sesión debe seguir viva", () => {
  test("al cerrar la sesión, el token aal2 deja de administrar aunque se inscriba otro teléfono", async () => {
    const { userId } = await db.createStaff("owner");
    const summary = () => db.rpc(userId, "business_summary", [IDS.business]);
    expect(await summary()).toMatchObject({ ok: true });
    await db.admin("delete from auth.sessions where user_id = $1", [userId]);
    await db.admin("insert into auth.mfa_factors (user_id, status) values ($1, 'verified')", [userId]);
    expect(await summary()).toMatchObject({ ok: false, code: "forbidden" });
  });

  test("al quitar el dispositivo con que se entró, Auth baja la sesión a aal1 y el token viejo no sirve", async () => {
    const { userId } = await db.createStaff("owner");
    await db.rpc(userId, "business_summary", [IDS.business]);
    await db.admin("update auth.sessions set aal = 'aal1' where user_id = $1", [userId]);
    expect(await db.rpc(userId, "business_summary", [IDS.business])).toMatchObject({ code: "forbidden" });
  });

  test("no vale la sesión de otra persona ni un token sin sesión", async () => {
    const { userId } = await db.createStaff("owner");
    for (const session_id of [owner.userId, undefined]) {
      await db.rpc(owner.userId, "business_summary", [IDS.business]);
      await db.pg.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify({ sub: userId, role: "authenticated", aal: "aal2", session_id })]);
      await db.pg.exec("set role authenticated");
      const { rows } = await db.pg.query<{ r: Json }>("select public.business_summary($1) as r", [IDS.business]);
      await db.pg.exec("reset role");
      expect(rows[0].r).toMatchObject({ code: "forbidden" });
    }
  });
});

describe("teléfono perdido", () => {
  const REASON = "Llamó y confirmó sus datos";
  const authorize = (business: string, staffId: string, opts: { by?: string; reason?: string; checked?: boolean | null } = {}) =>
    db.rpc(opts.by ?? admin, "platform_authorize_mfa_reset", [business, staffId, opts.reason ?? REASON, opts.checked === undefined ? true : opts.checked]);
  const service = async (fn: string, args: unknown[]) =>
    (await db.service<{ r: Json }>(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(", ")}) as r`, args))[0].r;
  const people = async (business: string) => (await db.rpc(admin, "platform_list_business_access", [business])).people as Json[];

  test("autorizar no quita nada; el servidor canjea la autorización una sola vez y anota el resultado", async () => {
    const target = await db.createStaff("owner");
    const r = await authorize(IDS.business, target.staffId);
    expect(r).toEqual({ ok: true, reset_id: expect.any(String) }); // no devuelve a quién afecta
    expect(await db.admin("select 1 from auth.mfa_factors where user_id = $1", [target.userId])).toHaveLength(1);
    expect(await service("mfa_reset_begin", [r.reset_id])).toEqual({ ok: true, user_id: target.userId });
    expect(await service("mfa_reset_begin", [r.reset_id])).toEqual({ ok: false, code: "invalid_state" });
    expect(await service("mfa_reset_finish", [r.reset_id, null, 1])).toEqual({ ok: true });
    expect(await service("mfa_reset_finish", [r.reset_id, "unknown", 0])).toEqual({ ok: false, code: "invalid_state" });

    const logs = await db.admin<{ business_id: string | null; outcome: string; details: Json }>(
      "select business_id, outcome, details from public.audit_log where action = 'platform.mfa_reset' and entity_id = $1 order by id", [target.staffId]);
    expect(logs.map((l) => [l.business_id, l.outcome, l.details.step])).toEqual([[null, "success", "authorized"], [null, "success", "finished"], [IDS.business, "success", undefined]]);
    expect(logs[0].details).toMatchObject({ reason: REASON, identity_checked: true, business_id: IDS.business });
    // El motivo no llega a la bitácora que lee el negocio.
    expect(JSON.stringify(logs[2])).not.toContain(REASON);
    expect((await people(IDS.business)).find((p) => p.staff_member_id === target.staffId)).toMatchObject({ devices: 1, last_reset: { status: "done" } });
  });

  test("un fallo a medias queda registrado y se puede repetir, aun sin dispositivos", async () => {
    const target = await db.createStaff("admin");
    const first = await authorize(IDS.business, target.staffId);
    await service("mfa_reset_begin", [first.reset_id]);
    await service("mfa_reset_finish", [first.reset_id, "remove_devices", 0]);
    expect((await people(IDS.business)).find((p) => p.staff_member_id === target.staffId)).toMatchObject({ last_reset: { status: "failed", failed_step: "remove_devices" } });
    await db.admin("delete from auth.mfa_factors where user_id = $1", [target.userId]);
    const second = await authorize(IDS.business, target.staffId);
    expect(await service("mfa_reset_begin", [second.reset_id])).toMatchObject({ ok: true });
  });

  test("exige motivo e identidad comprobada, y limita los intentos por persona", async () => {
    const target = await db.createStaff("owner");
    expect(await authorize(IDS.business, target.staffId, { reason: "no" })).toMatchObject({ code: "invalid_request" });
    for (const checked of [false, null]) expect(await authorize(IDS.business, target.staffId, { checked })).toMatchObject({ code: "identity_not_confirmed" });
    for (let i = 0; i < 5; i++) expect(await authorize(IDS.business, target.staffId)).toMatchObject({ ok: true });
    expect(await authorize(IDS.business, target.staffId)).toMatchObject({ code: "rate_limited" });
    const other = await platformAdmin();
    expect(await authorize(IDS.business, target.staffId, { by: other })).toMatchObject({ code: "rate_limited" });
  });

  test("solo dueños y administradores activos de ESE negocio; ni uno mismo ni quien administra la plataforma", async () => {
    const other = await otherBusiness();
    const foreign = await db.createStaff("owner", { businessId: other });
    const barista = await db.createStaff("barista");
    const manager = await db.createStaff("manager");
    const gone = await db.createStaff("admin");
    await db.admin("update public.staff_members set active = false where id = $1", [gone.staffId]);
    for (const id of [foreign.staffId, barista.staffId, manager.staffId, gone.staffId, randomUUID()]) expect(await authorize(IDS.business, id)).toMatchObject({ code: "not_found" });

    const colleague = await platformAdmin();
    const member = async (userId: string) => (await db.admin<{ id: string }>(
      "insert into public.staff_members (business_id, user_id, role, display_name) values ($1, $2, 'owner', 'Plataforma') returning id", [other, userId]))[0].id;
    expect(await authorize(other, await member(colleague))).toMatchObject({ code: "target_is_platform_admin" });
    expect(await authorize(other, await member(admin))).toMatchObject({ code: "cannot_reset_self" });
    expect((await people(other)).map((p) => p.blocked).sort()).toEqual([null, "platform_admin", "self"].sort());
  });

  test("si entre autorizar y ejecutar cambia de situación o pasan 10 minutos, no se ejecuta", async () => {
    const target = await db.createStaff("owner");
    const r = await authorize(IDS.business, target.staffId);
    await db.admin("update public.staff_members set active = false where id = $1", [target.staffId]);
    expect(await service("mfa_reset_begin", [r.reset_id])).toMatchObject({ ok: false });
    await db.admin("update public.staff_members set active = true where id = $1", [target.staffId]);
    await db.admin("update private.mfa_resets set created_at = now() - interval '11 minutes' where id = $1", [r.reset_id]);
    expect(await service("mfa_reset_begin", [r.reset_id])).toMatchObject({ ok: false });
  });

  test("nadie más lo autoriza ni ejecuta: anónimo, personal, dueños, administrador sin segundo paso", async () => {
    const target = await db.createStaff("owner");
    const args = [IDS.business, target.staffId, REASON, true];
    const foreign = await db.createStaff("owner", { businessId: await otherBusiness() });
    const barista = await db.createStaff("barista");
    for (const userId of [owner.userId, foreign.userId, barista.userId]) {
      expect(await db.rpc(userId, "platform_authorize_mfa_reset", args)).toEqual({ ok: false, code: "forbidden" });
      expect(await db.rpc(userId, "platform_list_business_access", [IDS.business])).toEqual({ ok: false, code: "forbidden" });
    }
    expect(await db.rpc(admin, "platform_authorize_mfa_reset", args, "aal1")).toEqual({ ok: false, code: "mfa_required" });
    await expect(db.rpc(null, "platform_authorize_mfa_reset", args)).rejects.toThrow(/permission denied/);
    // Ni el administrador puede saltarse al servidor o falsear el resultado.
    for (const userId of [null, owner.userId, admin]) {
      await expect(db.rpc(userId, "mfa_reset_begin", [randomUUID()])).rejects.toThrow(/permission denied/);
      await expect(db.rpc(userId, "mfa_reset_finish", [randomUUID(), null, 0])).rejects.toThrow(/permission denied/);
      await expect(db.as(userId, "select * from private.mfa_resets")).rejects.toThrow(/permission denied/);
    }
    await expect(db.service("select * from private.mfa_resets")).rejects.toThrow(/permission denied/);
    expect(await db.admin("select 1 from private.mfa_resets where staff_member_id = $1", [target.staffId])).toHaveLength(0);
  });

  test("la lista dice a qué otros negocios entra y no incluye al resto del personal", async () => {
    const other = await otherBusiness("Segundo local");
    const target = await db.createStaff("owner");
    const barista = await db.createStaff("barista");
    await db.admin("insert into public.staff_members (business_id, user_id, role, display_name) values ($1, $2, 'barista', 'X')", [other, target.userId]);
    const list = await people(IDS.business);
    expect(list.find((p) => p.staff_member_id === target.staffId)).toMatchObject({ role: "owner", email: await email(target.userId), devices: 1, blocked: null, other_businesses: ["Segundo local"], last_reset: null });
    expect(list.some((p) => p.staff_member_id === barista.staffId)).toBe(false);
    expect(JSON.stringify(list)).not.toContain(target.userId);
  });
});

describe("regla en la página pública", () => {
  const rule = async () => ((await db.rpc(null, "get_public_business", [SLUG])).business as Json).rule;
  test("solo sellos y recompensa de la versión vigente", async () => {
    const { userId } = owner;
    const rules = { name: "Programa", rewardDescription: "Un corte gratis", rewardConditions: "Interna", stampConditions: "Cortes", stampsRequired: 7, stampsPerPurchase: 1, minSecondsBetweenEarns: 0, maxEarnsPerDay: 3 };
    expect(await db.rpc(userId, "publish_campaign_version", [IDS.campaign, JSON.stringify(rules), "Regla de prueba"])).toMatchObject({ ok: true });
    expect(await rule()).toEqual({ stamps_required: 7, reward_description: "Un corte gratis" });
  });
  test("sin programa activo o en pausa no promete nada", async () => {
    await db.admin("update public.campaigns set is_active = false where id = $1", [IDS.campaign]);
    expect(await rule()).toBeNull();
    await db.admin("update public.campaigns set is_active = true where id = $1", [IDS.campaign]);
    await db.setSubscription(IDS.business, "courtesy", { suspended_at: "now()" });
    expect(await rule()).toBeNull();
    await db.setSubscription(IDS.business);
    expect(await rule()).not.toBeNull();
  });
});

describe("sucursales con el mismo nombre", () => {
  const save = (id: string | null, name: string, active = true, address: string | null = null) =>
    db.rpc(owner.userId, "upsert_branch", [IDS.business, id, `s-${randomUUID().slice(0, 8)}`, name, address, active]);

  test("crear, renombrar y reactivar: sin distinguir mayúsculas, acentos ni espacios", async () => {
    const a = await save(null, "Plaza Mérida");
    expect(a).toMatchObject({ ok: true });
    for (const name of ["Plaza Mérida", "plaza merida", "  PLAZA   MÉRIDA ", "Plaza\u00a0Me\u0301rida"]) expect(await save(null, name)).toMatchObject({ code: "duplicate_name" });
    const b = await save(null, "Plaza Norte");
    expect(await save(b.branch_id as string, "PLAZA MERIDA")).toMatchObject({ code: "duplicate_name" });
    expect(await save(b.branch_id as string, "Plaza norte")).toMatchObject({ ok: true }); // cambiar solo mayúsculas de la propia
    expect(await save(a.branch_id as string, "Plaza Mérida", false)).toMatchObject({ ok: true });
    expect(await save(b.branch_id as string, "Plaza Mérida")).toMatchObject({ ok: true }); // la otra ya está apagada
    expect(await save(a.branch_id as string, "Plaza Mérida", true)).toMatchObject({ code: "duplicate_name" });
    expect(await save(a.branch_id as string, "Plaza Mérida", false)).toMatchObject({ ok: true });
  });

  test("otro negocio puede usar el mismo nombre", async () => {
    const other = await otherBusiness();
    const { userId } = await db.createStaff("owner", { businessId: other });
    await save(null, "Compartida");
    expect(await db.rpc(userId, "upsert_branch", [other, null, "compartida", "Compartida", null, true])).toMatchObject({ ok: true });
  });

  test("dos a la vez esperan su turno: el candado se toma antes de comparar", async () => {
    await db.admin("begin");
    await db.admin("select private.branch_name_taken($1, null, 'Candado', true)", [IDS.business]);
    const locks = await db.admin("select 1 from pg_locks where locktype = 'advisory' and granted");
    await db.admin("rollback");
    expect(locks).toHaveLength(1);
  });

  test("las que ya estaban repetidas no detienen la migración y se pueden editar o corregir", async () => {
    const old = await TestDb.create({ stopBefore: MIGRATION });
    try {
      const [{ id: business }] = await old.admin<{ id: string }>("insert into public.businesses (slug, name) values ('viejo', 'Viejo') returning id");
      const [one, two] = await old.admin<{ id: string }>("insert into public.branches (business_id, slug, name) values ($1, 'principal', 'Matriz'), ($1, 'matriz', 'Matriz') returning id", [business]);
      await old.setSubscription(business);
      const boss = await old.createStaff("owner", { businessId: business });
      await old.applyMigration(MIGRATION);
      const edit = (id: string, name: string) => old.rpc(boss.userId, "upsert_branch", [business, id, "x", name, "Calle 1", true]);
      expect(await edit(one.id, "Matriz")).toMatchObject({ ok: true });
      expect(await edit(two.id, "Matriz 2")).toMatchObject({ ok: true });
      expect(await edit(two.id, "matriz")).toMatchObject({ code: "duplicate_name" });
    } finally { await old.close(); }
  }, 60_000);
});

describe("cumpleaños", () => {
  let barista: string;
  let month: number;
  beforeAll(async () => {
    barista = (await db.createStaff("barista")).userId;
    [{ month }] = await db.admin<{ month: number }>("select extract(month from now() at time zone 'America/Mexico_City')::int as month");
  });
  const claim = async (c: { userId: string; cardId: string }) => db.rpc(barista, "staff_claim_card", [IDS.branch, await db.scanToken(c.userId, c.cardId), randomHash()]);
  const set = (c: { userId: string }, m: number | null, consent: boolean, version = NEW) => db.rpc(c.userId, "set_my_birthday_offer", [SLUG, m, m && 15, consent, version]);
  const listed = async () => ((await db.rpc(owner.userId, "list_birthday_customers", [IDS.business, 50, 0])).customers as Json[]).map((c) => c.id);

  test("el personal lo ve solo de quien autorizó con el texto nuevo, este mes y sin fecha; al retirarlo desaparece", async () => {
    const c = await db.createCustomer();
    expect(await claim(c)).toMatchObject({ ok: true, birthday_this_month: false });
    await set(c, month, true, OLD);
    expect(await claim(c)).toMatchObject({ birthday_this_month: false });
    expect(await db.rpc(c.userId, "get_my_birthday_offer", [SLUG])).toMatchObject({ opted_in: true, needs_renewal: true, month });
    expect(await listed()).not.toContain(c.cardId);

    expect(await set(c, month, true)).toMatchObject({ ok: true });
    expect(await db.rpc(c.userId, "get_my_birthday_offer", [SLUG])).toMatchObject({ needs_renewal: false });
    const seen = await claim(c);
    expect(seen).toMatchObject({ birthday_this_month: true });
    expect(Object.keys(seen).filter((k) => /birth/.test(k))).toEqual(["birthday_this_month"]);
    expect(await listed()).toContain(c.cardId);

    await set(c, (month % 12) + 1, true);
    expect(await claim(c)).toMatchObject({ birthday_this_month: false });
    await set(c, month, true);
    await set(c, null, false);
    expect(await claim(c)).toMatchObject({ birthday_this_month: false });
    expect(await listed()).not.toContain(c.cardId);
  });

  test("el mes se calcula con la hora de Ciudad de México", async () => {
    const [{ def }] = await db.admin<{ def: string }>("select pg_get_functiondef('private.birthday_this_month(public.customers)'::regprocedure) as def");
    expect(def).toContain("now() at time zone 'America/Mexico_City'");
  });

  test("el listado es de administración con segundo paso y solo de su negocio; no trae fechas", async () => {
    const c = await db.createCustomer();
    await set(c, month, true);
    const r = await db.rpc(owner.userId, "list_birthday_customers", [IDS.business, 20, 0]);
    expect(JSON.stringify(r)).not.toMatch(/birth|consent|contact|email/);
    const foreign = await db.createStaff("owner", { businessId: await otherBusiness() });
    for (const userId of [barista, foreign.userId, c.userId]) expect(await db.rpc(userId, "list_birthday_customers", [IDS.business])).toMatchObject({ code: "forbidden" });
    expect(await db.rpc(owner.userId, "list_birthday_customers", [IDS.business], "aal1")).toMatchObject({ code: "forbidden" });
    await expect(db.rpc(null, "list_birthday_customers", [IDS.business])).rejects.toThrow(/permission denied/);
  });

  test("ni la dueña lee el día o el mes por la API; lo demás de sus clientes sí", async () => {
    for (const column of ["birth_month", "birth_day", "birthday_offer_consented_at", "birthday_offer_consent_version"]) {
      await expect(db.as(owner.userId, `select ${column} from public.customers`)).rejects.toThrow(/permission denied/);
      await expect(db.as(owner.userId, `select 1 from public.customers where ${column} is not null`)).rejects.toThrow(/permission denied/);
    }
    expect((await db.as(owner.userId, "select display_name, contact_email, status, closure_reason, disabled_at from public.customers")).length).toBeGreaterThan(0);
  });

  test("versión desconocida o nula: se rechaza", async () => {
    const c = await db.createCustomer();
    for (const version of ["2027-01-01", null]) expect(await db.rpc(c.userId, "set_my_birthday_offer", [SLUG, 3, 14, true, version])).toMatchObject({ code: "invalid_request" });
  });
});

describe("desde cuándo se puede volver a sumar", () => {
  const rule = (min: number, max: number) => db.rpc(owner.userId, "publish_campaign_version", [IDS.campaign, JSON.stringify({
    name: "Programa", rewardDescription: "Un corte gratis", stampConditions: "Cortes", stampsRequired: 9, stampsPerPurchase: 1, minSecondsBetweenEarns: min, maxEarnsPerDay: max }), "Cambio de prueba"]);
  test("espera mínima: a la hora exacta; máximo del día: hasta el día siguiente", async () => {
    const { userId } = await db.createStaff("barista");
    const c = await db.createCustomer();
    const limit = async () => (await db.rpc(userId, "staff_claim_card", [IDS.branch, await db.scanToken(c.userId, c.cardId), randomHash()])).earn_limit as Json;
    await rule(600, 3);
    expect(await limit()).toEqual({ max_per_day: 3, earned_today: 0, blocked: null, retry_after_seconds: 0 });
    expect(await db.stamp(userId, c, { key: idemKey() })).toMatchObject({ ok: true });
    const wait = await limit();
    expect(wait).toMatchObject({ blocked: "too_soon", available_at: expect.any(String) });
    expect(wait.available_in_seconds).toBe(wait.retry_after_seconds);
    await rule(0, 1);
    const [{ at }] = await db.admin<{ at: Date }>("select ((now() at time zone 'America/Mexico_City')::date + 1)::timestamp at time zone 'America/Mexico_City' as at");
    const full = await limit();
    expect(full.blocked).toBe("daily_limit");
    expect(new Date(full.available_at as string).toISOString()).toBe(new Date(at).toISOString());
    expect(full.available_in_seconds).toBeGreaterThan(0);
    // Con las dos causas, la espera corta no engaña.
    await rule(600, 1);
    expect(new Date((await limit()).available_at as string).getTime()).toBeGreaterThanOrEqual(new Date(at).getTime());
  });
});

describe("buscar un negocio por el correo de su dueño", () => {
  const find = async (q: string) => ((await db.rpc(admin, "platform_list_businesses", [q, 50, 0])).businesses as Json[]).map((b) => b.id);
  test("correo completo o su principio con arroba; ni personal ni comodines; no queda en la bitácora", async () => {
    const id = await otherBusiness("Florería Sol");
    const boss = await db.createStaff("owner", { businessId: id });
    const clerk = await db.createStaff("barista", { businessId: id });
    await db.admin("update auth.users set email = 'Azucena.Flores@correo.test' where id = $1", [boss.userId]);
    for (const q of ["azucena.flores@correo.test", " AZUCENA.FLORES@Correo.Test ", "azucena.flores@", "azucena.flores@corr"]) expect(await find(q)).toEqual([id]);
    for (const q of ["azucena.flores", "@correo.test", "a%@correo.test", "flores@correo.test", await email(clerk.userId)]) expect(await find(q)).toEqual([]);
    expect(await find("floreria")).toEqual([id]);
    const logs = await db.admin("select details from public.audit_log where action = 'platform.business_list'");
    expect(JSON.stringify(logs).toLowerCase()).not.toContain("azucena");
    expect(await db.rpc(boss.userId, "platform_list_businesses", ["azucena.flores@correo.test", 20, 0])).toEqual({ ok: false, code: "forbidden" });
  });
  test("también la invitación pendiente", async () => {
    const id = await otherBusiness();
    await db.admin("insert into public.staff_invitations (business_id, email, display_name, role) values ($1, 'pendiente@correo.test', 'P', 'owner')", [id]);
    expect(await find("pendiente@correo.test")).toEqual([id]);
  });
});

describe("QA-15: qué se anuló, en la tarjeta del cliente", () => {
  test("cada anulación trae tipo y fecha del original, de la propia tarjeta y sin motivo ni personal", async () => {
    const { userId, staffId } = await db.createStaff("manager");
    const c = await db.createCustomer();
    const other = await db.createCustomer();
    const customerOf = async (cardId: string) => (await db.admin<{ customer_id: string }>("select customer_id from public.loyalty_cards where id = $1", [cardId]))[0].customer_id;
    const [customerId, otherCustomerId] = [await customerOf(c.cardId), await customerOf(other.cardId)];
    const history = async () => ((await db.rpc(c.userId, "get_my_card", [SLUG])).history as Json[]);
    const [earn] = await db.admin<{ id: string; occurred_at: Date }>(
      `insert into public.ledger_events (business_id, card_id, customer_id, event_type, stamps_delta, reason, idempotency_key, source, actor_staff_id, occurred_at)
       values ($1, $2, $3, 'manual_adjustment', 1, 'Motivo interno A', $4, 'admin_console', $5, now() - interval '2 days') returning id, occurred_at`, [IDS.business, c.cardId, customerId, idemKey(), staffId]);
    const [foreign] = await db.admin<{ id: string }>(
      `insert into public.ledger_events (business_id, card_id, customer_id, event_type, stamps_delta, reason, idempotency_key, source, actor_staff_id)
       values ($1, $2, $3, 'manual_adjustment', 1, 'De otra tarjeta', $4, 'admin_console', $5) returning id`, [IDS.business, other.cardId, otherCustomerId, idemKey(), staffId]);
    for (const [related, reason] of [[earn.id, "Motivo interno B"], [foreign.id, "Motivo interno C"]]) {
      await db.admin(`insert into public.ledger_events (business_id, card_id, customer_id, event_type, stamps_delta, reason, related_event_id, idempotency_key, source, actor_staff_id)
        values ($1, $2, $3, 'reverse', -1, $4, $5, $6, 'admin_console', $7)`, [IDS.business, c.cardId, customerId, reason, related, idemKey(), staffId]);
    }
    const all = await history();
    const reverses = all.filter((h) => h.event_type === "reverse");
    expect(reverses.map((h) => h.reversed_type).sort()).toEqual(["manual_adjustment", null].sort());
    expect(new Date(reverses.find((h) => h.reversed_type)?.reversed_at as string).toISOString()).toBe(new Date(earn.occurred_at).toISOString());
    expect(all.find((h) => h.id === earn.id)).toMatchObject({ reversed_type: null, reversed_at: null });
    expect(JSON.stringify(all)).not.toMatch(/Motivo|reason|staff|related/);
    expect(JSON.stringify(all)).not.toContain(userId);
  });
});
