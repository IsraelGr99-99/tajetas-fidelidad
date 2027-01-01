import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { IDS, type Json, TestDb, idemKey, randomHash } from "./harness";

/** ADR-043: el acceso por suscripción lo decide y lo hace cumplir la base. */
const MIGRATION = "20270104100000_suscripciones.sql";
let db: TestDb;
let owner: string;
let admin: string;
let baristas: { userId: string; staffId: string }[];
let platform: string;

beforeAll(async () => {
  db = await TestDb.create();
  owner = (await db.createStaff("owner")).userId;
  admin = (await db.createStaff("admin")).userId;
  baristas = await Promise.all([db.createStaff("barista")]);
  platform = await db.createUser({ email: "panel@plataforma.test" });
  await db.admin("insert into private.platform_admins (user_id) values ($1)", [platform]);
  await db.enrollMfa(platform);
  // Que la espera y el máximo por día no se mezclen con lo que aquí se prueba.
  await db.rpc(owner, "publish_campaign_version", [IDS.campaign, rules(), "Regla para las pruebas"]);
});
afterAll(async () => { await db?.close(); });
beforeEach(async () => {
  await db.admin("delete from private.rate_limit_hits");
  await db.setSubscription(IDS.business);
});

const rules = (stamps = 2) => JSON.stringify({ name: "Prueba", rewardDescription: "Un café", stampsRequired: stamps, stampsPerPurchase: 2, minSecondsBetweenEarns: 0, maxEarnsPerDay: 20 });
const mail = () => `persona-${randomUUID().slice(0, 8)}@correo.test`;
const SLUG = "negocio-ejemplo";
const newBusiness = async (name = "Ajeno") => {
  const [{ id }] = await db.admin<{ id: string }>("insert into public.businesses (slug, name, customer_enrollment_open) values ($1, $2, true) returning id", [`n-${randomUUID().slice(0, 8)}`, name]);
  return id;
};

const HOUR = 3_600_000;
const T0 = Date.UTC(2027, 2, 1, 6, 30); // fecha cualquiera; los plazos cruzan cambios de horario en varias zonas
const at = (hours: number, ms = 0) => new Date(T0 + hours * HOUR + ms).toISOString();
async function accessAt(sub: Record<string, unknown>, when: string, zone = "UTC") {
  await db.admin(`set timezone = '${zone}'`);
  const [r] = await db.admin<{ access: string; state: string }>(
    `select private.subscription_access(s, $2::timestamptz) as access, private.subscription_state(s, $2::timestamptz) as state
     from jsonb_populate_record(null::private.subscriptions, $1::jsonb) s`,
    [JSON.stringify({ business_id: IDS.business, cancel_at_period_end: false, ...sub }), when]);
  await db.admin("set timezone = 'UTC'");
  return [r.access, r.state];
}

describe("fronteras de fechas", () => {
  // Cada fecha es el primer instante del estado nuevo: un milisegundo antes sigue el anterior.
  test.each<[string, Record<string, unknown>, [number, string, string, string, string][]]>([
    ["prueba", { status: "trial", trial_ends_at: at(0) }, [[0, "full", "trial", "grace", "grace"], [168, "grace", "grace", "redeem_only", "redeem_only"], [1608, "redeem_only", "redeem_only", "closed", "closed"]]],
    ["pago vencido", { status: "past_due", past_due_since: at(0) }, [[0, "full", "past_due", "grace", "grace"], [168, "grace", "grace", "redeem_only", "redeem_only"], [1608, "redeem_only", "redeem_only", "closed", "closed"]]],
    ["cancelación programada", { status: "active", cancel_at_period_end: true, current_period_end: at(0) }, [[0, "full", "cancel_scheduled", "redeem_only", "redeem_only"], [1440, "redeem_only", "redeem_only", "closed", "closed"]]],
    ["cancelada", { status: "canceled", ended_at: at(0) }, [[1440, "redeem_only", "redeem_only", "closed", "closed"]]],
    ["suspendida en cortesía", { status: "courtesy", suspended_at: at(0) }, [[1440, "redeem_only", "suspended", "closed", "suspended"]]],
    // La causa más restrictiva manda: suspendida a media gracia.
    ["suspendida en gracia", { status: "trial", trial_ends_at: at(0), suspended_at: at(24) }, [[24, "grace", "suspended", "redeem_only", "suspended"], [1464, "redeem_only", "suspended", "closed", "suspended"]]],
    ["suspendida ya en solo canje", { status: "trial", trial_ends_at: at(0), suspended_at: at(200) }, [[168, "grace", "suspended", "redeem_only", "suspended"], [1608, "redeem_only", "suspended", "closed", "suspended"]]],
    ["pago vencido con cancelación programada", { status: "past_due", past_due_since: at(0), cancel_at_period_end: true, current_period_end: at(48) }, [[48, "grace", "grace", "redeem_only", "redeem_only"], [1488, "redeem_only", "redeem_only", "closed", "closed"]]],
  ])("%s", async (_, sub, edges) => {
    for (const zone of ["UTC", "America/Mexico_City", "America/New_York"]) {
      for (const [hour, before, beforeState, after, afterState] of edges) {
        expect({ zone, hour, r: await accessAt(sub, at(hour, -1), zone) }).toEqual({ zone, hour, r: [before, beforeState] });
        expect({ zone, hour, r: await accessAt(sub, at(hour), zone) }).toEqual({ zone, hour, r: [after, afterState] });
      }
    }
  });

  test("cortesía y pago al corriente no vencen solos; sin fila, cerrado", async () => {
    expect(await accessAt({ status: "courtesy" }, "2099-01-01T00:00:00Z")).toEqual(["full", "courtesy"]);
    expect(await accessAt({ status: "active", current_period_end: at(0) }, "2099-01-01T00:00:00Z")).toEqual(["full", "active"]);
    // Una fecha de prueba vieja no pesa si después se dio cortesía o se pagó.
    expect(await accessAt({ status: "courtesy", trial_ends_at: at(0) }, at(5000))).toEqual(["full", "courtesy"]);
    const id = await newBusiness();
    expect(await db.admin("select private.business_access($1) as a", [id])).toEqual([{ a: "closed" }]);
  });
});

/** Prepara con acceso completo; la función devuelta es la llamada que se prueba con la suscripción ya cambiada. */
type Prepare = () => Promise<() => Promise<Json>>;
const reward = async () => {
  const c = await db.createCustomer();
  expect(await db.stamp(baristas[0].userId, c, { quantity: 2 })).toMatchObject({ ok: true, rewards_balance: 1 });
  return c;
};
const hold = async (c: { userId: string; cardId: string }, purpose: "identify" | "redeem") => {
  const h = randomHash();
  expect(await db.rpc(baristas[0].userId, "staff_claim_card", [IDS.branch, await db.scanToken(c.userId, c.cardId, purpose), h])).toMatchObject({ ok: true });
  return h;
};
const YES = "ok";
const NO = "subscription_required";
const PAUSED = "program_paused";
/** nombre → [preparación, solo canje, cerrado]. En completo y en gracia todas responden `ok`. */
const MATRIX: Record<string, [Prepare, string, string]> = {
  add_stamp: [async () => { const h = await hold(await db.createCustomer(), "identify"); return () => db.rpc(baristas[0].userId, "add_stamp", [IDS.branch, h, 1, idemKey()]); }, NO, NO],
  redeem_reward: [async () => { const h = await hold(await reward(), "redeem"); return () => db.rpc(baristas[0].userId, "redeem_reward", [IDS.branch, idemKey(), h]); }, YES, NO],
  "staff_claim_card (visita)": [async () => { const c = await db.createCustomer(); const t = await db.scanToken(c.userId, c.cardId); return () => db.rpc(baristas[0].userId, "staff_claim_card", [IDS.branch, t, randomHash()]); }, NO, NO],
  "staff_claim_card (canje)": [async () => { const c = await reward(); const t = await db.scanToken(c.userId, c.cardId, "redeem"); return () => db.rpc(baristas[0].userId, "staff_claim_card", [IDS.branch, t, randomHash()]); }, YES, NO],
  staff_release_hold: [async () => { const h = await hold(await db.createCustomer(), "identify"); return () => db.rpc(baristas[0].userId, "staff_release_hold", [h]); }, YES, YES],
  "issue_scan_token (visita)": [async () => { const c = await db.createCustomer(); return () => db.rpc(c.userId, "issue_scan_token", [c.cardId, "identify", randomHash(), 60]); }, PAUSED, PAUSED],
  "issue_scan_token (canje)": [async () => { const c = await reward(); return () => db.rpc(c.userId, "issue_scan_token", [c.cardId, "redeem", randomHash(), 60]); }, YES, PAUSED],
  "adjust_stamps (sumar)": [async () => { const c = await db.createCustomer(); return () => db.rpc(owner, "adjust_stamps", [c.cardId, 1, "Ajuste de prueba", idemKey()]); }, NO, NO],
  "adjust_stamps (restar)": [async () => { const c = await db.createCustomer(); await db.stamp(baristas[0].userId, c); return () => db.rpc(owner, "adjust_stamps", [c.cardId, -1, "Ajuste de prueba", idemKey()]); }, NO, NO],
  "reverse_ledger_event (sello)": [async () => { const e = await db.stamp(baristas[0].userId, await db.createCustomer()); return () => db.rpc(owner, "reverse_ledger_event", [e.event_id, "Se dio por error", idemKey(), "voided"]); }, NO, NO],
  "reverse_ledger_event (canje)": [async () => {
    const e = await db.rpc(baristas[0].userId, "redeem_reward", [IDS.branch, idemKey(), await hold(await reward(), "redeem")]);
    return () => db.rpc(owner, "reverse_ledger_event", [e.event_id, "Se canjeó por error", idemKey(), "voided"]);
  }, YES, NO],
  "enroll_customer (nuevo)": [async () => { const u = await db.createUser({ email: mail() }); return () => db.rpc(u, "enroll_customer", [SLUG, "Ana", "2026-12-22"]); }, PAUSED, PAUSED],
  "enroll_customer (ya tenía tarjeta)": [async () => { const c = await db.createCustomer(); return () => db.rpc(c.userId, "enroll_customer", [SLUG, "Ana", "2026-12-22"]); }, YES, YES],
  "enroll_customer_with_birthday (nuevo)": [async () => { const u = await db.createUser({ email: mail() }); return () => db.rpc(u, "enroll_customer_with_birthday", [SLUG, "Ana", "2026-12-22", 3, 14, true, "2026-10-26"]); }, PAUSED, PAUSED],
  "enroll_customer_with_birthday (ya tenía tarjeta)": [async () => { const c = await db.createCustomer(); return () => db.rpc(c.userId, "enroll_customer_with_birthday", [SLUG, "Ana", "2026-12-22", 3, 14, true, "2026-10-26"]); }, YES, YES],
  "set_my_birthday_offer (aceptar)": [async () => { const c = await db.createCustomer(); return () => db.rpc(c.userId, "set_my_birthday_offer", [SLUG, 3, 14, true, "2026-10-26"]); }, PAUSED, PAUSED],
  "set_my_birthday_offer (retirar)": [async () => { const c = await db.createCustomer(); await db.rpc(c.userId, "set_my_birthday_offer", [SLUG, 3, 14, true, "2026-10-26"]); return () => db.rpc(c.userId, "set_my_birthday_offer", [SLUG, null, null, false, null]); }, YES, YES],
  disable_my_customer_account: [async () => { const c = await db.createCustomer(); return () => db.rpc(c.userId, "disable_my_customer_account", [SLUG, "otro", "Pausa de prueba"]); }, YES, YES],
  reactivate_my_customer_account: [async () => { const c = await db.createCustomer(); await db.rpc(c.userId, "disable_my_customer_account", [SLUG, "otro", "Pausa de prueba"]); return () => db.rpc(c.userId, "reactivate_my_customer_account", [SLUG, "2026-12-22"]); }, YES, PAUSED],
  delete_my_customer_data: [async () => { const c = await db.createCustomer(); return () => db.rpc(c.userId, "delete_my_customer_data", [SLUG, "privacidad"]); }, YES, YES],
  get_my_card: [async () => { const c = await reward(); return () => db.rpc(c.userId, "get_my_card", [SLUG]); }, YES, YES],
  my_card_status: [async () => { const c = await db.createCustomer(); return () => db.rpc(c.userId, "my_card_status", [c.cardId]); }, YES, YES],
  invite_staff: [async () => () => db.rpc(owner, "invite_staff", [IDS.business, mail(), "Nueva", "barista", [IDS.branch]]), NO, NO],
  revoke_staff_invitation: [async () => { const i = await db.rpc(owner, "invite_staff", [IDS.business, mail(), "Nueva", "barista", [IDS.branch]]); return () => db.rpc(owner, "revoke_staff_invitation", [i.invitation_id]); }, YES, YES],
  "update_staff_member (desactivar)": [async () => { const s = await db.createStaff("barista"); return () => db.rpc(owner, "update_staff_member", [s.staffId, "barista", false, [IDS.branch]]); }, YES, YES],
  "update_staff_member (cambiar rol)": [async () => { const s = await db.createStaff("manager"); return () => db.rpc(owner, "update_staff_member", [s.staffId, "barista", true, [IDS.branch]]); }, YES, YES],
  "update_staff_member (reactivar)": [async () => { const s = await db.createStaff("barista"); await db.rpc(owner, "update_staff_member", [s.staffId, "barista", false, [IDS.branch]]); return () => db.rpc(owner, "update_staff_member", [s.staffId, "barista", true, [IDS.branch]]); }, NO, NO],
  upsert_branch: [async () => () => db.rpc(owner, "upsert_branch", [IDS.business, null, `s-${randomUUID().slice(0, 8)}`, `Sucursal ${randomUUID().slice(0, 8)}`, null, true]), NO, NO],
  publish_campaign_version: [async () => () => db.rpc(owner, "publish_campaign_version", [IDS.campaign, rules(), "Cambio de prueba"]), NO, NO],
  set_business_brand: [async () => () => db.rpc(owner, "set_business_brand", [IDS.business, "Negocio de ejemplo", null, null, null, null, null, null, null]), NO, NO],
  set_business_privacy: [async () => () => db.rpc(owner, "set_business_privacy", [IDS.business, "Ana Ruiz", "Calle 1", "datos@correo.test"]), YES, YES],
  // ADR-044: pagar tiene que poderse justo cuando el programa está en pausa.
  accept_platform_terms: [async () => () => db.rpc(owner, "accept_platform_terms", [IDS.business, "2026-12-31", "2026-12-31"]), YES, YES],
  get_billing_status: [async () => () => db.rpc(owner, "get_billing_status", [IDS.business, "2026-12-31", "2026-12-31"]), YES, YES],
  authorize_billing: [async () => { await db.rpc(owner, "accept_platform_terms", [IDS.business, "2026-12-31", "2026-12-31"]); return () => db.rpc(owner, "authorize_billing", [IDS.business, "checkout", "2026-12-31", "2026-12-31"]); }, YES, YES],
  set_business_card_theme: [async () => () => db.rpc(owner, "set_business_card_theme", [IDS.business, "#172b4d", "#f6bb54", "#ffffff", null]), NO, NO],
  set_business_card_design: [async () => () => db.rpc(owner, "set_business_card_design", [IDS.business, "#172b4d", "#f6bb54", "#ffffff", "check", "{}"]), NO, NO],
  "set_customer_enrollment (abrir)": [async () => { await db.admin("update public.businesses set privacy_responsible = 'Ana Ruiz', privacy_address = 'Calle 1', privacy_email = 'datos@correo.test' where id = $1", [IDS.business]); return () => db.rpc(owner, "set_customer_enrollment", [IDS.business, true, true]); }, NO, NO],
  "set_customer_enrollment (cerrar)": [async () => async () => { const r = await db.rpc(owner, "set_customer_enrollment", [IDS.business, false]); await db.admin("update public.businesses set customer_enrollment_open = true where id = $1", [IDS.business]); return r; }, YES, YES],
  business_summary: [async () => () => db.rpc(owner, "business_summary", [IDS.business]), YES, YES],
  list_ledger: [async () => () => db.rpc(owner, "list_ledger", [IDS.business, null, 5, null]), YES, YES],
  list_staff: [async () => () => db.rpc(owner, "list_staff", [IDS.business]), YES, YES],
  admin_find_customers: [async () => () => db.rpc(owner, "admin_find_customers", [IDS.business, "nadie@correo.test"]), YES, YES],
  platform_set_enrollment: [async () => () => db.rpc(platform, "platform_set_enrollment", [IDS.business, true, true]), YES, YES],
  platform_get_business: [async () => () => db.rpc(platform, "platform_get_business", [IDS.business]), YES, YES],
};
/** Segundos de margen a cada lado de cada frontera; `0` es la frontera exacta. */
const POINTS: [string, string, 0 | 1 | 2][] = [
  ["prueba vigente", "now() + interval '1 minute'", 0],
  ["primer instante de gracia", "now()", 0],
  ["último minuto de gracia", "now() - interval '167 hours 59 minutes'", 0],
  ["primer instante de solo canje", "now() - interval '168 hours'", 1],
  ["último minuto de solo canje", "now() - interval '1607 hours 59 minutes'", 1],
  ["primer instante cerrado", "now() - interval '1608 hours'", 2],
];

describe("matriz de funciones por estado", () => {
  test.each(Object.entries(MATRIX))("%s", async (name, [prepare, redeemOnly, closed]) => {
    for (const [point, trial_ends_at, phase] of POINTS) {
      await db.admin("delete from private.rate_limit_hits");
      await db.setSubscription(IDS.business);
      const call = await prepare();
      await db.setSubscription(IDS.business, "trial", { trial_ends_at });
      const r = await call();
      expect({ name, point, r: r.ok ? YES : r.code }).toEqual({ name, point, r: [YES, redeemOnly, closed][phase] });
    }
  });

  test("toda RPC ejecutable por un usuario está en la matriz o en la lista de excepciones", async () => {
    const rows = await db.admin<{ name: string }>(`select distinct p.proname as name from pg_proc p
      where p.pronamespace = 'public'::regnamespace and has_function_privilege('authenticated', p.oid, 'execute')`);
    const covered = new Set(Object.keys(MATRIX).map((k) => k.split(" ")[0]));
    // Lecturas de la propia sesión, o acciones del panel que no dependen del estado del negocio.
    const exempt = ["claim_staff_invitations", "get_my_account_status", "get_my_birthday_offer", "get_my_signup_eligibility", "get_platform_context", "get_public_business", "get_signup_status",
      "get_staff_context", "list_birthday_customers", "platform_audit_log", "platform_authorize_billing_sync", "platform_authorize_mfa_reset", "platform_billing_overview", "platform_change_slug", "platform_clear_demo", "platform_create_business", "platform_home", "platform_list_business_access", "platform_list_businesses", "platform_reissue_owner_invitation",
      "platform_resolve_billing_notice", "platform_revoke_owner_invitation", "platform_search_businesses", "platform_service_status", "platform_set_signups", "platform_set_subscription", "platform_trial_notices_status", "signup_create_business"];
    expect(rows.map((r) => r.name).filter((n) => !covered.has(n)).sort()).toEqual(exempt);
  });

  test("un rechazo no gasta el código ni mueve saldos, y al reactivar se puede usar", async () => {
    const c = await db.createCustomer();
    const token = await db.scanToken(c.userId, c.cardId);
    const h = randomHash();
    await db.setSubscription(IDS.business, "courtesy", { suspended_at: "now()" });
    expect(await db.rpc(baristas[0].userId, "staff_claim_card", [IDS.branch, token, h])).toEqual({ ok: false, code: NO });
    await db.setSubscription(IDS.business);
    expect(await db.rpc(baristas[0].userId, "staff_claim_card", [IDS.branch, token, h])).toMatchObject({ ok: true });
    await db.setSubscription(IDS.business, "courtesy", { suspended_at: "now()" });
    const key = idemKey();
    expect(await db.rpc(baristas[0].userId, "add_stamp", [IDS.branch, h, 1, key])).toEqual({ ok: false, code: NO });
    expect(await db.card(c.cardId)).toEqual({ stamps_balance: 0, rewards_balance: 0, consistent: true });
    await db.setSubscription(IDS.business);
    const done = await db.rpc(baristas[0].userId, "add_stamp", [IDS.branch, h, 1, key]);
    expect(done).toMatchObject({ ok: true, stamps_balance: 1 });
    // Un reintento de lo ya registrado responde igual aunque el negocio esté cerrado.
    await db.setSubscription(IDS.business, "canceled", { ended_at: "now() - interval '90 days'" });
    expect(await db.rpc(baristas[0].userId, "add_stamp", [IDS.branch, h, 1, key])).toEqual({ ...done, replayed: true });
  });

  test("invitaciones: la del dueño se acepta siempre; la del personal espera a que haya acceso", async () => {
    const [boss, helper] = [mail(), mail()];
    await db.rpc(owner, "invite_staff", [IDS.business, boss, "Socia", "owner", []]);
    await db.rpc(owner, "invite_staff", [IDS.business, helper, "Ayuda", "barista", [IDS.branch]]);
    const [bossId, helperId] = [await db.createUser({ email: boss }), await db.createUser({ email: helper })];
    await db.setSubscription(IDS.business, "canceled", { ended_at: "now() - interval '90 days'" });
    expect(await db.rpc(helperId, "get_staff_context", [])).toEqual({ ok: true, memberships: [] }); // sin aviso: la app no debe insistir
    expect(await db.rpc(helperId, "claim_staff_invitations", [])).toEqual({ ok: true, claimed: 0 });
    expect(await db.rpc(bossId, "claim_staff_invitations", [])).toEqual({ ok: true, claimed: 1 });
    await db.setSubscription(IDS.business);
    expect(await db.rpc(helperId, "claim_staff_invitations", [])).toEqual({ ok: true, claimed: 1 });
  });
});

describe("quién ve qué", () => {
  const membership = async (userId: string, aal?: "aal1") => ((await db.rpc(userId, "get_staff_context", [], aal)).memberships as Json[])[0];

  test("solo el dueño con segundo paso ve fechas; el personal no sabe de la gracia", async () => {
    await db.setSubscription(IDS.business, "trial", { trial_ends_at: "now() - interval '1 day'" });
    expect(await membership(owner)).toMatchObject({ access: "grace", subscription: { state: "grace", access: "grace" } });
    expect(await membership(owner, "aal1")).toMatchObject({ access: "grace", subscription: null });
    for (const userId of [admin, baristas[0].userId]) expect(await membership(userId)).toMatchObject({ access: "full", subscription: null });
    await db.setSubscription(IDS.business, "trial", { trial_ends_at: "now() - interval '8 days'" });
    for (const userId of [admin, baristas[0].userId]) expect(await membership(userId)).toMatchObject({ access: "redeem_only", subscription: null });
  });

  test("el cliente y el público solo saben si el programa está abierto", async () => {
    const c = await db.createCustomer();
    for (const [ends, program] of [["now() + interval '1 day'", "open"], ["now() - interval '1 day'", "open"], ["now() - interval '8 days'", "redeem_only"], ["now() - interval '90 days'", "closed"]]) {
      await db.setSubscription(IDS.business, "trial", { trial_ends_at: ends });
      const seen = [await db.rpc(c.userId, "get_my_card", [SLUG]), await db.rpc(null, "get_public_business", [SLUG])];
      expect(seen).toMatchObject([{ program }, { business: { program } }]);
      expect(JSON.stringify(seen)).not.toMatch(/subscription|trial|grace|past_due|suspended/);
    }
  });

  test("cada negocio tiene su propio estado", async () => {
    const other = await newBusiness();
    await db.setSubscription(other, "canceled", { ended_at: "now() - interval '90 days'" });
    const outsider = (await db.createStaff("owner", { businessId: other, branchAccess: false })).userId;
    expect(await membership(outsider)).toMatchObject({ business_id: other, access: "closed" });
    expect(JSON.stringify(await db.rpc(outsider, "get_staff_context", []))).not.toContain(IDS.business);
    expect(await db.stamp(baristas[0].userId, await db.createCustomer())).toMatchObject({ ok: true });
    expect(await db.rpc(outsider, "upsert_branch", [other, null, "nueva", "Nueva", null, true])).toMatchObject({ code: NO });
    // Lo ajeno responde "sin permiso", no el estado del otro negocio.
    expect(await db.rpc(outsider, "upsert_branch", [IDS.business, null, "nueva", "Nueva", null, true])).toMatchObject({ code: "forbidden" });
  });

  test("nadie lee ni escribe las tablas ni cambia su propia suscripción por la API", async () => {
    const c = await db.createCustomer();
    for (const table of ["subscriptions", "platform_settings", "business_signups"]) {
      for (const sql of [`select * from private.${table}`, `delete from private.${table}`]) {
        for (const userId of [null, owner, admin, baristas[0].userId, c.userId, platform]) await expect(db.as(userId, sql)).rejects.toThrow(/permission denied/);
        await expect(db.service(sql)).rejects.toThrow(/permission denied/);
      }
    }
    const change = [IDS.business, "courtesy", "Me lo doy gratis", 1];
    for (const userId of [owner, admin, baristas[0].userId, c.userId]) {
      expect(await db.rpc(userId, "platform_set_subscription", change, "aal2")).toEqual({ ok: false, code: "forbidden" });
      expect(await db.rpc(userId, "platform_set_signups", [true, "Lo abro yo"], "aal2")).toEqual({ ok: false, code: "forbidden" });
    }
    await expect(db.rpc(null, "platform_set_subscription", change)).rejects.toThrow(/permission denied/);
    const sync = "select public.billing_sync_subscription($1, 'cliente-1', 'suscripcion-1', 'active', now())";
    for (const userId of [null, owner, platform]) await expect(db.as(userId, sync, [IDS.business])).rejects.toThrow(/permission denied/);
  });
});

describe("panel de plataforma", () => {
  const sub = async (id: string) => ((await db.rpc(platform, "platform_get_business", [id])).business as Json).subscription as Json;
  const set = async (id: string, action: string, days?: number, version?: number) =>
    db.rpc(platform, "platform_set_subscription", [id, action, "Motivo de prueba", version ?? (await sub(id)).version, days ?? null]);
  const days = (iso: unknown) => Math.round((Date.parse(iso as string) - Date.now()) / (24 * HOUR));

  test("extender, dar cortesía, suspender y reactivar, con bitácora que el negocio no lee", async () => {
    const id = await newBusiness();
    await db.setSubscription(id, "trial", { trial_ends_at: "now() + interval '3 days'" });
    const boss = (await db.createStaff("owner", { businessId: id, branchAccess: false })).userId;
    expect(days(((await set(id, "extend_trial", 10)).subscription as Json).trial_ends_at)).toBe(13);
    await db.setSubscription(id, "trial", { trial_ends_at: "now() - interval '40 days'" });
    const extended = (await set(id, "extend_trial", 10)).subscription as Json; // vencida: cuenta desde hoy
    expect([days(extended.trial_ends_at), extended.access]).toEqual([10, "full"]);

    expect(((await set(id, "suspend")).subscription)).toMatchObject({ state: "suspended", access: "redeem_only" });
    expect(await set(id, "suspend")).toEqual({ ok: false, code: "invalid_state" });
    expect(((await set(id, "resume")).subscription)).toMatchObject({ state: "trial", access: "full" });
    expect(await set(id, "resume")).toEqual({ ok: false, code: "invalid_state" });
    expect(((await set(id, "courtesy")).subscription)).toMatchObject({ state: "courtesy", access: "full" });

    const history = (await sub(id)).history as Json[];
    expect(history.map((h) => h.action)).toEqual(["courtesy", "resume", "suspend", "extend_trial", "extend_trial"]);
    expect(history[0]).toMatchObject({ reason: "Motivo de prueba" });
    expect(await db.as(boss, "select 1 from public.audit_log where action = 'platform.subscription_set'")).toEqual([]);
  });

  test("exige motivo, días válidos y la versión que se estaba viendo", async () => {
    const id = await newBusiness();
    await db.setSubscription(id, "trial", { trial_ends_at: "now()" });
    const call = (action: string | null, reason: string | null, version: number | null, n: number | null) =>
      db.rpc(platform, "platform_set_subscription", [id, action, reason, version, n]);
    for (const args of [["suspend", " ", 1, null], ["suspend", null, 1, null], ["borrar", "Motivo largo", 1, null], [null, "Motivo largo", 1, null], ["suspend", "Motivo largo", null, null],
      ["extend_trial", "Motivo largo", 1, null], ["extend_trial", "Motivo largo", 1, 0], ["extend_trial", "Motivo largo", 1, 91], ["suspend", "Motivo largo", 1, 5]]) {
      expect({ args, r: await call(...(args as Parameters<typeof call>)) }).toEqual({ args, r: { ok: false, code: "invalid_request" } });
    }
    expect(await call("extend_trial", "Doble clic", 1, 5)).toMatchObject({ ok: true });
    expect(await call("extend_trial", "Doble clic", 1, 5)).toEqual({ ok: false, code: "stale_state" });
  });

  test("filtra por estado calculado y no muestra identificadores externos", async () => {
    const tag = randomUUID().slice(0, 8);
    const ids: Record<string, string> = {};
    for (const [state, status, at] of [["trial", "trial", { trial_ends_at: "now() + interval '1 day'" }], ["grace", "trial", { trial_ends_at: "now()" }],
      ["redeem_only", "canceled", { ended_at: "now()" }], ["suspended", "courtesy", { suspended_at: "now()" }], ["courtesy", "courtesy", {}],
      ["cancel_scheduled", "active", { cancel_at_period_end: "true", current_period_end: "now() + interval '1 day'" }]] as [string, string, Record<string, string>][]) {
      ids[state] = await newBusiness(`Filtro ${tag}`);
      await db.setSubscription(ids[state], status, at);
    }
    ids.closed = await newBusiness(`Filtro ${tag}`); // sin suscripción
    for (const [state, id] of Object.entries(ids)) {
      const r = await db.rpc(platform, "platform_list_businesses", [tag, 20, 0, state]);
      expect({ state, total: r.total, id: (r.businesses as Json[])[0]?.id }).toEqual({ state, total: 1, id });
    }
    expect(await db.rpc(platform, "platform_list_businesses", [tag, 20, 0])).toMatchObject({ total: 7 });
    expect(await db.rpc(platform, "platform_list_businesses", [tag, 20, 0, "inventado"])).toMatchObject({ total: 0 });
    expect(JSON.stringify(await sub(ids.trial))).not.toMatch(/external/);
  });
});

describe("punto de conexión de pagos", () => {
  type Sync = { customer?: string; sub?: string; status?: string; end?: string; cancel?: boolean; pastDue?: string | null; ended?: string | null };
  const sync = async (id: string, v: Sync) => (await db.service<{ r: Json }>(
    "select public.billing_sync_subscription($1, $2, $3, $4, $5, $6, $7, $8) as r",
    [id, v.customer ?? `cliente-${id}`, v.sub ?? `suscripcion-${id}`, v.status ?? "active", v.end ?? "2099-01-01T00:00:00Z", v.cancel ?? false, v.pastDue ?? null, v.ended ?? null]))[0].r;
  const row = async (id: string) => (await db.admin<Json>("select *, private.business_access(business_id) as access from private.subscriptions where business_id = $1", [id]))[0];
  const trial = async () => { const id = await newBusiness(); await db.setSubscription(id, "trial", { trial_ends_at: "now() - interval '30 days'" }); return id; };

  test("pagar devuelve el acceso; repetir el aviso no cambia nada; un reintento fallido no reinicia la gracia", async () => {
    const id = await trial();
    expect(await sync(id, {})).toEqual({ ok: true, changed: true });
    expect(await row(id)).toMatchObject({ status: "active", access: "full", version: 2 });
    expect(await sync(id, {})).toEqual({ ok: true, changed: false });
    const since = new Date(Date.now() - 5 * 24 * HOUR).toISOString();
    await sync(id, { status: "past_due", pastDue: since });
    expect(await sync(id, { status: "past_due", pastDue: new Date().toISOString() })).toEqual({ ok: true, changed: false });
    expect(await row(id)).toMatchObject({ status: "past_due", access: "grace", past_due_since: new Date(since) });
    await sync(id, {});
    expect(await row(id)).toMatchObject({ access: "full", past_due_since: null });
    expect(await sync(id, { status: "canceled" })).toEqual({ ok: true, changed: true });
    expect(await sync(id, { status: "canceled" })).toEqual({ ok: true, changed: false });
    expect(await row(id)).toMatchObject({ access: "redeem_only" });
  });

  test("rechaza identificadores de otro negocio o que cambian, y deja volver a suscribirse", async () => {
    const [a, b] = [await trial(), await trial()];
    await sync(a, {});
    const conflict = { ok: false, code: "external_id_conflict" };
    expect(await sync(b, { customer: `cliente-${a}` })).toEqual(conflict);
    expect(await sync(b, { sub: `suscripcion-${a}` })).toEqual(conflict);
    expect(await sync(a, { customer: "otro-cliente" })).toEqual(conflict);
    expect(await sync(a, { sub: "otra-suscripcion" })).toEqual(conflict);
    await sync(a, { status: "canceled" });
    expect(await sync(a, { sub: "otra-suscripcion" })).toEqual({ ok: true, changed: true });
    // El aviso atrasado de la suscripción anterior no tumba a la nueva.
    expect(await sync(a, { status: "canceled" })).toEqual(conflict);
    expect(await sync(a, { status: "inventado" })).toEqual({ ok: false, code: "invalid_request" });
    expect(await sync(randomUUID(), {})).toEqual({ ok: false, code: "not_found" });
  });

  test("con un cobro en curso el panel no regala ni extiende, pero sí suspende; pagar no levanta la suspensión", async () => {
    const id = await trial();
    await sync(id, {});
    const act = async (action: string, n: number | null = null) => db.rpc(platform, "platform_set_subscription", [id, action, "Motivo de prueba", (await row(id)).version, n]);
    expect(await act("courtesy")).toEqual({ ok: false, code: "billing_managed" });
    expect(await act("extend_trial", 5)).toEqual({ ok: false, code: "billing_managed" });
    expect(await act("suspend")).toMatchObject({ ok: true });
    await sync(id, { end: "2099-02-01T00:00:00Z" });
    expect(await row(id)).toMatchObject({ status: "active", access: "redeem_only" });
  });
});

describe("la migración sobre datos existentes", () => {
  test("deja a todos en cortesía sin cambiar una sola fila de negocio, y se detiene si una función no es la esperada", async () => {
    const old = await TestDb.create({ stopBefore: MIGRATION });
    try {
      await old.admin("insert into public.businesses (slug, name, customer_enrollment_open) values ('uno', 'Uno', true), ('dos', 'Dos', false)");
      const rows = () => old.admin("select * from public.businesses order by slug");
      const before = await rows();
      const [{ def }] = await old.admin<{ def: string }>("select pg_get_functiondef('public.upsert_branch(uuid,uuid,text,text,text,boolean)'::regprocedure) as def");
      await old.admin(def.replace("  if p_branch_id is not null then", "  if (p_branch_id is not null) then"));
      await expect(old.applyMigration(MIGRATION)).rejects.toThrow(/upsert_branch.*no tiene la forma esperada/);
      expect(await old.admin("select to_regclass('private.subscriptions') as t")).toEqual([{ t: null }]);
      await old.admin(def);
      await old.applyMigration(MIGRATION);
      expect(await rows()).toEqual(before);
      expect(await old.admin("select b.slug, s.status, private.business_access(b.id) as access from public.businesses b join private.subscriptions s on s.business_id = b.id order by 1"))
        .toEqual([{ slug: "dos", status: "courtesy", access: "full" }, { slug: "uno", status: "courtesy", access: "full" }]);
      expect(await old.rpc(null, "get_signup_status", [])).toEqual({ ok: true, open: false });
    } finally {
      await old.close();
    }
  });

  test("no depende de la migración que borra las tablas de venta: sirve antes y después de ella", async () => {
    const DESTRUCTIVE = "20270103110000_elimina_tablas_de_venta.sql";
    const old = await TestDb.create({ stopBefore: DESTRUCTIVE });
    try {
      await old.admin("insert into public.businesses (slug, name) values ('uno', 'Uno')");
      await old.applyMigration(MIGRATION);
      const access = "select private.business_access(id) as access from public.businesses";
      expect(await old.admin(access)).toEqual([{ access: "full" }]);
      await old.applyMigration(DESTRUCTIVE);
      expect(await old.admin(access)).toEqual([{ access: "full" }]);
    } finally {
      await old.close();
    }
  });
});
