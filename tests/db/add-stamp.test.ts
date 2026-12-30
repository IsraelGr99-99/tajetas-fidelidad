import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { IDS, type Json, TestDb, idemKey, sha256, ticketHash } from "./harness";

const MIGRATION = "20270102100000_sello_simple.sql";
const SLUG = "negocio-ejemplo";

type Customer = { userId: string; cardId: string };
type Staff = { userId: string; staffId: string };
type Rules = { reward?: string; required?: number; perVisit?: number; perDay?: number; wait?: number; stamp?: string | null; conditions?: string | null; cap?: Json };

let db: TestDb;
let owner: Staff;
let manager: Staff;
let barista: Staff;

beforeAll(async () => {
  db = await TestDb.create();
  owner = await db.createStaff("owner", { branchAccess: false });
  manager = await db.createStaff("manager");
  barista = await db.createStaff("barista");
});
afterAll(async () => {
  await db?.close();
});
// El límite de 60 sellos por persona en 10 minutos es real; cada prueba empieza sin consumo.
beforeEach(async () => {
  await db.admin("delete from private.rate_limit_hits");
});

const rulesJson = (r: Rules) => JSON.stringify({
  name: "Tarjeta de sellos", rewardDescription: r.reward ?? "Un corte", stampsRequired: r.required ?? 9, stampsPerPurchase: r.perVisit ?? 1,
  minSecondsBetweenEarns: r.wait ?? 0, maxEarnsPerDay: r.perDay ?? 20,
  ...(r.stamp !== undefined ? { stampConditions: r.stamp } : {}), ...(r.conditions !== undefined ? { rewardConditions: r.conditions } : {}),
  ...(r.cap ? { rewardCap: r.cap } : {}),
});
async function publish(r: Rules) {
  const done = await db.rpc(owner.userId, "publish_campaign_version", [IDS.campaign, rulesJson(r), "Regla de prueba"]);
  expect(done).toMatchObject({ ok: true });
}
async function claim(c: Customer, purpose: "identify" | "redeem" = "identify", staff = barista) {
  const hold = sha256(`hold-${crypto.randomUUID()}`);
  const r = await db.rpc(staff.userId, "staff_claim_card", [IDS.branch, await db.scanToken(c.userId, c.cardId, purpose), hold]);
  expect(r).toMatchObject({ ok: true });
  return { r, hold };
}
const add = (hold: string | null, quantity: number | null = 1, key: string | null = idemKey(), staff = barista, branch: string = IDS.branch) =>
  db.rpc(staff.userId, "add_stamp", [branch, hold, quantity, key]);
const visit = async (c: Customer, quantity = 1) => add((await claim(c)).hold, quantity);
const redeem = async (c: Customer, key = idemKey()) => db.rpc(barista.userId, "redeem_reward", [IDS.branch, key, (await claim(c, "redeem")).hold]);
const events = (cardId: string) =>
  db.admin<{ id: string; event_type: string; stamps_delta: number; purchase_id: string | null; reward_value_cap_cents: number | null; occurred_at: Date; validation: Json }>(
    "select id, event_type, stamps_delta, purchase_id, reward_value_cap_cents, occurred_at, validation from public.ledger_events where card_id = $1 order by occurred_at, (event_type = 'reward_issued')", [cardId]);
const intact = async (c: Customer, stamps: number, rewards = 0) =>
  expect(await db.card(c.cardId)).toEqual({ stamps_balance: stamps, rewards_balance: rewards, consistent: true });

describe("add_stamp: sumar", () => {
  test("suma sin producto, precio ni folio, y deja historial y auditoría", async () => {
    await publish({ required: 9, perVisit: 3 });
    const c = await db.createCustomer();
    const { r, hold } = await claim(c);
    const done = await add(hold, 2);
    expect(done).toEqual({
      ok: true, replayed: false, event_id: expect.any(String), card_id: c.cardId,
      stamps_added: 2, rewards_issued: 0, stamps_balance: 2, rewards_balance: 0, stamps_required: 9,
    });
    expect((r.earn_preview as Json[])[1]).toEqual({ stamps_added: 2, reward_issued: false, stamps_balance: 2 });
    const [e] = await db.admin(
      `select event_type, stamps_delta, purchase_id, purchase_reference_hash, source, actor_staff_id, branch_id,
        (select version from public.campaign_versions v where v.id = campaign_version_id) = (select max(version) from public.campaign_versions) as current_rule
       from public.ledger_events where id = $1`, [done.event_id]);
    expect(e).toEqual({
      event_type: "earn", stamps_delta: 2, purchase_id: null, purchase_reference_hash: null, source: "staff_qr",
      actor_staff_id: barista.staffId, branch_id: IDS.branch, current_rule: true,
    });
    const [audit] = await db.admin<{ outcome: string; details: Json }>("select outcome, details from public.audit_log where entity_id = $1", [done.event_id]);
    expect(audit).toMatchObject({ outcome: "success", details: { card_id: c.cardId, stamps: 2, rewards_issued: 0 } });
    // Ni la auditoría ni el historial guardan el código del apartado.
    const [leak] = await db.admin<{ n: number }>(
      "select ((select count(*) from public.audit_log a where a::text like '%' || $1 || '%') + (select count(*) from public.ledger_events l where l::text like '%' || $1 || '%'))::int as n", [hold]);
    expect(leak.n).toBe(0);
    expect(await db.admin("select 1 from public.purchases where card_id = $1", [c.cardId])).toHaveLength(0);
    await intact(c, 2);
  });

  test("lo anunciado es lo que se registra: sin completar, justo y con sobrantes", async () => {
    await publish({ required: 4, perVisit: 3 });
    for (const [start, quantity, stamps, rewards] of [[0, 1, 1, 0], [0, 3, 3, 0], [1, 3, 0, 1], [2, 3, 1, 1], [3, 3, 2, 1]]) {
      const c = await db.createCustomer();
      if (start) await db.rpc(owner.userId, "adjust_stamps", [c.cardId, start, "Saldo inicial de prueba", idemKey()]);
      const { r, hold } = await claim(c);
      const done = await add(hold, quantity);
      expect((r.earn_preview as Json[])[quantity - 1]).toEqual({ stamps_added: quantity, reward_issued: rewards === 1, stamps_balance: stamps });
      expect(done).toMatchObject({ stamps_added: quantity, rewards_issued: rewards, stamps_balance: stamps, rewards_balance: rewards });
      await intact(c, stamps, rewards);
    }
  });

  test("si sobra más de una tarjeta entera sale una recompensa por visita", async () => {
    await publish({ required: 10 });
    const c = await db.createCustomer();
    await db.rpc(owner.userId, "adjust_stamps", [c.cardId, 9, "Saldo inicial de prueba", idemKey()]);
    await publish({ required: 3 });
    expect(await visit(c)).toMatchObject({ rewards_issued: 1, stamps_balance: 7, rewards_balance: 1 });
    expect(await visit(c)).toMatchObject({ rewards_issued: 1, stamps_balance: 5, rewards_balance: 2 });
    await intact(c, 5, 2);
  });

  test("sello y recompensa comparten fecha: el cliente ve la recompensa, no solo el sello", async () => {
    await publish({ required: 1, reward: "Un corte" });
    const c = await db.createCustomer();
    await visit(c);
    const [earn, reward] = await events(c.cardId);
    expect(reward.occurred_at).toEqual(earn.occurred_at);
    expect(await db.rpc(c.userId, "my_card_status", [c.cardId, null])).toMatchObject({
      last_change: { kind: "earn", stamps_added: 1, reward_issued: true, reward_description: "Un corte" },
    });
  });
});

describe("add_stamp: cantidad", () => {
  test("cero, negativa, nula y mayor al máximo se rechazan sin gastar el apartado", async () => {
    await publish({ perVisit: 2 });
    const c = await db.createCustomer();
    const { hold } = await claim(c);
    for (const q of [0, -1, -100, null]) expect(await add(hold, q)).toEqual({ ok: false, code: "invalid_quantity" });
    for (const q of [3, 5, 2147483647]) expect(await add(hold, q)).toEqual({ ok: false, code: "invalid_quantity", max_per_visit: 2 });
    await intact(c, 0);
    expect(await add(hold, 2)).toMatchObject({ ok: true, stamps_added: 2 });
  });

  test("manda la regla vigente al confirmar, no la que se anunció al escanear", async () => {
    await publish({ perVisit: 3 });
    const c = await db.createCustomer();
    const { r, hold } = await claim(c);
    expect(r.earn_preview).toHaveLength(3);
    await publish({ perVisit: 1 });
    expect(await add(hold, 3)).toEqual({ ok: false, code: "invalid_quantity", max_per_visit: 1 });
    expect(await add(hold, 1)).toMatchObject({ ok: true, stamps_added: 1 });
  });
});

describe("add_stamp: reintentos", () => {
  test("la misma solicitud devuelve exactamente el mismo resultado, aunque la tarjeta haya cambiado", async () => {
    await publish({ required: 2, perVisit: 2 });
    const c = await db.createCustomer();
    const { hold } = await claim(c);
    const key = idemKey();
    const first = await add(hold, 2, key);
    expect(first).toMatchObject({ rewards_issued: 1, stamps_balance: 0, rewards_balance: 1 });
    expect(await add(hold, 2, key)).toEqual({ ...first, replayed: true });
    await redeem(c);
    await visit(c);
    await publish({ required: 7 });
    await db.admin("delete from public.scan_tokens"); // La limpieza periódica no debe romper un reintento.
    expect(await add(hold, 2, key)).toEqual({ ...first, replayed: true });
    expect((await events(c.cardId)).filter((e) => e.event_type === "earn")).toHaveLength(2);
    await intact(c, 1);
  });

  test("la misma llave con otra carga es conflicto", async () => {
    await publish({ perVisit: 3 });
    const c = await db.createCustomer();
    const { hold } = await claim(c);
    const key = idemKey();
    expect((await add(hold, 2, key)).ok).toBe(true);
    const conflict = { ok: false, code: "idempotency_conflict" };
    expect(await add(hold, 1, key)).toEqual(conflict);
    expect(await add((await claim(c)).hold, 2, key)).toEqual(conflict);
    expect(await add((await claim(await db.createCustomer())).hold, 2, key)).toEqual(conflict);
    expect(await add(hold, 2, key, manager)).toEqual(conflict);
    await intact(c, 2);
  });

  test("una llave de otra operación o de un sello con compra no se confunde", async () => {
    await publish({});
    const c = await db.createCustomer();
    const key = idemKey();
    await db.rpc(owner.userId, "adjust_stamps", [c.cardId, 1, "Ajuste de prueba", key]);
    expect(await add((await claim(c)).hold, 1, key)).toMatchObject({ code: "idempotency_conflict" });
    const old = idemKey();
    const { hold } = await claim(c);
    await db.rpc(barista.userId, "record_earn", [IDS.branch, old, ticketHash(), JSON.stringify([{ product_id: await db.productId("Americano (ejemplo)"), quantity: 1 }]), hold, null, null]);
    expect(await add(hold, 1, old)).toMatchObject({ code: "idempotency_conflict" });
    await intact(c, 2);
  });
});

describe("add_stamp: apartado", () => {
  test("es de un solo uso", async () => {
    await publish({});
    const c = await db.createCustomer();
    const { hold } = await claim(c);
    expect((await add(hold)).ok).toBe(true);
    expect(await add(hold)).toEqual({ ok: false, code: "token_invalid" });
    await intact(c, 1);
  });

  test("vencido, cancelado, inventado, de canje o el propio QR del cliente no sirven", async () => {
    await publish({ required: 1 });
    const c = await db.createCustomer();
    const expired = await claim(c);
    await db.admin("update public.scan_tokens set created_at = now() - interval '6 minutes', expires_at = now() - interval '1 second' where token_hash = $1", [expired.hold]);
    const released = await claim(c);
    await db.rpc(barista.userId, "staff_release_hold", [released.hold]);
    const direct = await db.scanToken(c.userId, c.cardId);
    for (const hold of [expired.hold, released.hold, sha256("inventado"), direct]) expect(await add(hold)).toEqual({ ok: false, code: "token_invalid" });
    await visit(c);
    expect(await add((await claim(c, "redeem")).hold)).toEqual({ ok: false, code: "token_invalid" });
    await intact(c, 0, 1);
  });

  test("de otra persona o de otra sucursal no sirve", async () => {
    await publish({});
    const [branch] = await db.admin<{ id: string }>("insert into public.branches (business_id, slug, name) values ($1, 'norte', 'Norte') returning id", [IDS.business]);
    await db.admin("insert into public.staff_branch_access (staff_member_id, branch_id, business_id) values ($1, $2, $3)", [barista.staffId, branch.id, IDS.business]);
    const c = await db.createCustomer();
    const { hold } = await claim(c);
    for (const other of [manager, owner]) expect(await add(hold, 1, idemKey(), other)).toEqual({ ok: false, code: "token_invalid" });
    expect(await add(hold, 1, idemKey(), barista, branch.id)).toEqual({ ok: false, code: "token_invalid" });
    await intact(c, 0);
    expect((await add(hold)).ok).toBe(true);
  });

  test("datos mal formados", async () => {
    const c = await db.createCustomer();
    const { hold } = await claim(c);
    for (const [h, key] of [[null, idemKey()], ["xyz", idemKey()], [hold.toUpperCase(), idemKey()], [hold, null], [hold, "corta"], [hold, "con espacios y más"]] as const) {
      expect(await add(h, 1, key)).toEqual({ ok: false, code: "invalid_request" });
    }
  });
});

describe("add_stamp: quién puede", () => {
  test("sin sesión, cliente, personal inactivo o sin la sucursal", async () => {
    await publish({});
    const c = await db.createCustomer();
    const { hold } = await claim(c);
    await expect(db.rpc(null, "add_stamp", [IDS.branch, hold, 1, idemKey()])).rejects.toThrow(/permission denied/);
    const far = await db.createStaff("barista", { branchAccess: false });
    const gone = await db.createStaff("barista");
    await db.admin("update public.staff_members set active = false where id = $1", [gone.staffId]);
    for (const who of [{ userId: c.userId, staffId: "" }, far, gone]) expect(await add(hold, 1, idemKey(), who)).toEqual({ ok: false, code: "forbidden" });
    expect(await add(hold, 1, idemKey(), barista, crypto.randomUUID())).toEqual({ ok: false, code: "forbidden" });
    await intact(c, 0);
  });

  test("otro negocio no puede usar la sucursal ni el apartado", async () => {
    const [b] = await db.admin<{ id: string }>("insert into public.businesses (slug, name) values ('otro-negocio', 'Otro') returning id");
    const [branch] = await db.admin<{ id: string }>("insert into public.branches (business_id, slug, name) values ($1, 'centro', 'Centro') returning id", [b.id]);
    const outsider = await db.createStaff("owner", { businessId: b.id });
    const c = await db.createCustomer();
    const { hold } = await claim(c);
    expect(await add(hold, 1, idemKey(), outsider)).toEqual({ ok: false, code: "forbidden" });
    expect(await add(hold, 1, idemKey(), outsider, branch.id)).toEqual({ ok: false, code: "token_invalid" });
    await intact(c, 0);
  });

  test("owner y admin necesitan el segundo paso", async () => {
    const admin = await db.createStaff("admin");
    const c = await db.createCustomer();
    for (const boss of [owner, admin]) {
      const { hold } = await claim(c, "identify", boss);
      expect(await db.rpc(boss.userId, "add_stamp", [IDS.branch, hold, 1, idemKey()], "aal1")).toEqual({ ok: false, code: "forbidden" });
      expect((await add(hold, 1, idemKey(), boss)).ok).toBe(true);
    }
  });

  test("nadie se sella a sí mismo, ni con un apartado que ya existiera", async () => {
    const c = await db.createCustomer();
    const { hold } = await claim(c);
    await db.admin("update public.customers set auth_user_id = $2 where auth_user_id = $1", [c.userId, barista.userId]);
    expect(await add(hold)).toEqual({ ok: false, code: "self_service_forbidden" });
    await intact(c, 0);
  });

  test("cliente dado de baja o programa en pausa", async () => {
    const c = await db.createCustomer();
    const { hold } = await claim(c);
    await db.admin("update public.customers set status = 'disabled', disabled_at = now(), closure_reason = 'Prueba', closure_category = 'otro' where auth_user_id = $1", [c.userId]);
    expect(await add(hold)).toEqual({ ok: false, code: "card_inactive" });
    await db.admin("update public.customers set status = 'active', disabled_at = null, closure_reason = null, closure_category = null where auth_user_id = $1", [c.userId]);
    await db.admin("update public.campaigns set is_active = false where id = $1", [IDS.campaign]);
    expect(await add(hold)).toEqual({ ok: false, code: "no_active_campaign" });
    await db.admin("update public.campaigns set is_active = true where id = $1", [IDS.campaign]);
    expect((await add(hold)).ok).toBe(true);
  });
});

describe("add_stamp: frecuencia y uso", () => {
  test("espera mínima: se rechaza y el mismo apartado sirve al terminar", async () => {
    await publish({ wait: 600 });
    const c = await db.createCustomer();
    expect((await visit(c)).ok).toBe(true);
    const { r, hold } = await claim(c);
    expect(r.earn_limit).toMatchObject({ blocked: "too_soon" });
    const key = idemKey();
    const rejected = await add(hold, 1, key);
    expect(rejected).toMatchObject({ ok: false, code: "too_soon" });
    expect(rejected.retry_after_seconds).toBeGreaterThan(590);
    expect(rejected.retry_after_seconds).toBeLessThanOrEqual(600);
    await db.rewindLastEarn(c.cardId, 601);
    expect(await add(hold, 1, key)).toMatchObject({ ok: true, replayed: false, stamps_balance: 2 });
  });

  test("máximo diario: cuenta visitas, no sellos, por día del negocio", async () => {
    await publish({ perVisit: 3, perDay: 2 });
    const c = await db.createCustomer();
    await visit(c, 3);
    await visit(c, 1);
    expect(await visit(c)).toEqual({ ok: false, code: "daily_limit" });
    await intact(c, 4);
    // Los de ayer no cuentan.
    await db.admin("alter table public.ledger_events disable trigger ledger_events_append_only");
    await db.admin("update public.ledger_events set occurred_at = occurred_at - interval '1 day' where card_id = $1", [c.cardId]);
    await db.admin("alter table public.ledger_events enable trigger ledger_events_append_only");
    expect((await visit(c)).ok).toBe(true);
  });

  test("60 sellos por persona en 10 minutos, compartidos con record_earn; los reintentos no cuentan", async () => {
    await publish({});
    const c = await db.createCustomer();
    const { hold } = await claim(c);
    const key = idemKey();
    await add(hold, 1, key);
    await db.admin("update private.rate_limit_hits set hits = 60 where bucket = $1", [`earn:${barista.staffId}`]);
    const next = await claim(c);
    expect(await add(next.hold)).toEqual({ ok: false, code: "rate_limited" });
    expect(await add(hold, 1, key)).toMatchObject({ ok: true, replayed: true });
  });
});

describe("reversos, ajustes y consultas con sellos sin compra", () => {
  test("revertir quita los sellos de la visita y, si completó la tarjeta, la recompensa", async () => {
    await publish({ required: 4, perVisit: 3 });
    const c = await db.createCustomer();
    const first = await visit(c, 3);
    const second = await visit(c, 3);
    await intact(c, 2, 1);
    expect(await db.rpc(manager.userId, "reverse_ledger_event", [second.event_id, "Se dio por error", idemKey()])).toMatchObject({ ok: true, stamps_balance: 3, rewards_balance: 0 });
    expect(await db.rpc(manager.userId, "reverse_ledger_event", [second.event_id, "Otra vez", idemKey()])).toMatchObject({ code: "already_reversed" });
    expect((await db.rpc(manager.userId, "reverse_ledger_event", [first.event_id, "Se dio por error", idemKey()])).ok).toBe(true);
    await intact(c, 0);
  });

  test("si la recompensa ya se entregó, el reverso pide revisión", async () => {
    await publish({ required: 1 });
    const c = await db.createCustomer();
    const done = await visit(c);
    expect((await redeem(c)).ok).toBe(true);
    expect(await db.rpc(owner.userId, "reverse_ledger_event", [done.event_id, "Se dio por error", idemKey()])).toMatchObject({ code: "requires_manual_review" });
  });

  test("un ajuste completa la tarjeta con las condiciones vigentes y sin tope", async () => {
    await publish({ required: 3, conditions: "Un café regular de hasta 12 oz" });
    const c = await db.createCustomer();
    await visit(c);
    expect(await db.rpc(owner.userId, "adjust_stamps", [c.cardId, 2, "Sellos de papel", idemKey()])).toMatchObject({ rewards_issued: 1, stamps_balance: 0 });
    const reward = (await events(c.cardId)).find((e) => e.event_type === "reward_issued");
    expect(reward?.reward_value_cap_cents).toBeNull();
    expect(await redeem(c)).toMatchObject({ ok: true, reward_value_cap_cents: null, reward_conditions: "Un café regular de hasta 12 oz" });
    await intact(c, 0);
  });

  test("resumen y movimientos los cuentan igual que los de compra", async () => {
    await publish({ required: 9 });
    const before = await db.rpc(owner.userId, "business_summary", [IDS.business]);
    const c = await db.createCustomer();
    const done = await visit(c);
    const after = await db.rpc(owner.userId, "business_summary", [IDS.business]);
    expect(Number(after.earns_today) - Number(before.earns_today)).toBe(1);
    const row = async () => ((await db.rpc(manager.userId, "list_ledger", [IDS.business, IDS.branch, 100, null])).events as Json[]).find((e) => e.id === done.event_id);
    expect(await row()).toMatchObject({
      event_type: "earn", source: "staff_qr", actor_name: "Persona barista", purchase_total_cents: null, purchase_status: null, reversed: false, reversible: true,
    });
    await db.rpc(manager.userId, "reverse_ledger_event", [done.event_id, "Se dio por error", idemKey()]);
    expect(await row()).toMatchObject({ reversed: true, reversible: false });
  });
});

describe("textos versionados con la regla", () => {
  test("lo ganado conserva condiciones o tope de su versión, para cliente, personal, canje y Wallet", async () => {
    await publish({ reward: "ANTIGUA", required: 1, stamp: null, conditions: null, cap: { kind: "fixed", maxCents: 6500 } });
    const c = await db.createCustomer();
    await visit(c);
    await publish({ reward: "CON CONDICIONES", required: 1, stamp: "Cortes y barba", conditions: "De lunes a jueves" });
    await visit(c);
    await publish({ reward: "NUEVA", required: 5, stamp: "Solo cortes", conditions: "Con cita" });

    const pending = [
      { reward_description: "ANTIGUA", reward_conditions: null, reward_value_cap_cents: 6500 },
      { reward_description: "CON CONDICIONES", reward_conditions: "De lunes a jueves", reward_value_cap_cents: null },
    ];
    const mine = await db.rpc(c.userId, "get_my_card", [SLUG]);
    expect(mine.pending_rewards).toMatchObject(pending);
    expect(mine.campaign).toMatchObject({ reward_description: "NUEVA", stamp_conditions: "Solo cortes", reward_conditions: "Con cita", has_reward_cap: false });
    const [snapshot] = await db.service<{ r: Json }>("select public.wallet_card_snapshot($1) as r", [c.cardId]);
    expect(snapshot.r).toMatchObject({ reward_description: "NUEVA", stamps_required: 5, pending_rewards: pending });
    expect((await claim(c)).r).toMatchObject({ reward_description: "NUEVA", stamp_conditions: "Solo cortes", reward_conditions: "Con cita", pending_rewards: pending });

    const first = await claim(c, "redeem");
    expect(first.r).toMatchObject({ reward_description: "ANTIGUA", reward_conditions: null });
    const key = idemKey();
    const done = await db.rpc(barista.userId, "redeem_reward", [IDS.branch, key, first.hold]);
    expect(done).toMatchObject({ reward_description: "ANTIGUA", reward_conditions: null, reward_value_cap_cents: 6500 });
    expect(await db.rpc(barista.userId, "redeem_reward", [IDS.branch, key, first.hold])).toEqual({ ...done, replayed: true });
    expect((await claim(c, "redeem")).r).toMatchObject({ reward_description: "CON CONDICIONES", reward_conditions: "De lunes a jueves" });
    expect(await redeem(c)).toMatchObject({ reward_description: "CON CONDICIONES", reward_conditions: "De lunes a jueves", reward_value_cap_cents: null });
    await intact(c, 0);
  });

  test("una regla anterior con tope fijo lo conserva también en los sellos nuevos", async () => {
    await publish({ required: 1, cap: { kind: "fixed", maxCents: 6500 } });
    const c = await db.createCustomer();
    await visit(c);
    expect((await events(c.cardId)).at(-1)).toMatchObject({ event_type: "reward_issued", reward_value_cap_cents: 6500 });
  });

  test("una regla ligada al producto más barato no promete $0 cuando no hay productos", async () => {
    await publish({ required: 1, cap: { kind: "min_eligible_item_in_completing_ticket", maxCents: null } });
    await db.admin("update public.products set active = false");
    const c = await db.createCustomer();
    await visit(c);
    expect((await events(c.cardId)).at(-1)?.reward_value_cap_cents).toBeNull();
    await db.admin("update public.products set active = true");
  });

  test("texto plano con límites", async () => {
    const attempt = (r: Rules) => db.rpc(owner.userId, "publish_campaign_version", [IDS.campaign, rulesJson(r), "Regla de prueba"]);
    for (const bad of ["ab", "x".repeat(281), "<b>Cortes</b>", "con\ttabulador", "con \u0007 control"]) {
      expect(await attempt({ stamp: bad })).toMatchObject({ code: "invalid_rules" });
      expect(await attempt({ conditions: bad })).toMatchObject({ code: "invalid_rules" });
    }
    expect((await attempt({ stamp: `Cortes\n${"x".repeat(273)}`, conditions: "  " })).ok).toBe(true);
    const [v] = await db.admin<{ stamp_conditions: string; reward_conditions: string | null }>("select stamp_conditions, reward_conditions from public.campaign_versions order by version desc limit 1");
    expect(v.stamp_conditions).toHaveLength(280);
    expect(v.reward_conditions).toBeNull();
  });

  test("la app anterior puede publicar con tope y no borra los textos que no conoce", async () => {
    await publish({ stamp: "Cortes y barba", conditions: "Con cita" });
    await publish({ cap: { kind: "fixed", maxCents: 5000 } });
    const [v] = await db.admin("select stamp_conditions, reward_conditions, reward_cap_kind, reward_cap_max_cents from public.campaign_versions order by version desc limit 1");
    expect(v).toEqual({ stamp_conditions: "Cortes y barba", reward_conditions: "Con cita", reward_cap_kind: "fixed", reward_cap_max_cents: 5000 });
  });

  test("la app anterior puede leer una tarjeta con regla sin tope y sumar con compra", async () => {
    await publish({ required: 1 });
    const c = await db.createCustomer();
    expect((await db.rpc(c.userId, "get_my_card", [SLUG])).campaign).toMatchObject({ reward_cap_kind: "min_eligible_item_in_completing_ticket", reward_cap_max_cents: null });
    const { hold } = await claim(c);
    const items = JSON.stringify([{ product_id: await db.productId("Americano (ejemplo)"), quantity: 1 }]);
    expect(await db.rpc(barista.userId, "record_earn", [IDS.branch, idemKey(), ticketHash(), items, hold, null, null])).toMatchObject({ ok: true, rewards_issued: 1 });
    expect((await redeem(c)).ok).toBe(true);
    await intact(c, 0);
  });
});

describe("restricciones del historial", () => {
  const insert = (overrides: Record<string, unknown>) => {
    const row = { business_id: IDS.business, branch_id: IDS.branch, event_type: "earn", stamps_delta: 1, rewards_delta: 0, idempotency_key: idemKey(), source: "staff_qr", ...overrides };
    const columns = Object.keys(row);
    return db.admin(`insert into public.ledger_events (${columns.join(", ")}) values (${columns.map((_, i) => `$${i + 1}`).join(", ")}) returning id`, Object.values(row));
  };

  test("sin compra, un sello exige quién lo dio, la regla y la sucursal; sin tope, una recompensa exige su versión", async () => {
    await publish({});
    const c = await db.createCustomer();
    const [ids] = await db.admin<{ customer_id: string; version: string }>(
      "select customer_id, (select id from public.campaign_versions order by version desc limit 1) as version from public.loyalty_cards where id = $1", [c.cardId]);
    const card = { card_id: c.cardId, customer_id: ids.customer_id };
    const full = { ...card, campaign_version_id: ids.version, actor_staff_id: barista.staffId };
    for (const missing of [{ actor_staff_id: null }, { campaign_version_id: null }, { branch_id: null }, { stamps_delta: 0 }, { stamps_delta: -1 }, { rewards_delta: 1 }]) {
      await expect(insert({ ...full, ...missing })).rejects.toThrow(/ledger_events_check/);
    }
    const [earn] = await insert(full);
    const reward = { ...full, event_type: "reward_issued", stamps_delta: -9, rewards_delta: 1, related_event_id: earn.id };
    await expect(insert({ ...reward, campaign_version_id: null })).rejects.toThrow(/ledger_events_check/);
    await expect(insert({ ...reward, related_event_id: null })).rejects.toThrow(/ledger_events_check/);
    await expect(insert({ ...card, event_type: "redeem", stamps_delta: 0, rewards_delta: -1 })).rejects.toThrow(/ledger_events_check/);
    await expect(insert({ ...card, event_type: "manual_adjustment" })).rejects.toThrow(/ledger_events_check/);
    await expect(db.admin("update public.ledger_events set stamps_delta = 5 where id = $1", [earn.id])).rejects.toThrow();
    await expect(db.admin("delete from public.ledger_events where id = $1", [earn.id])).rejects.toThrow();
  });

  test("al aplicarse sobre datos existentes no cambia historial, saldos, firmas ni permisos", async () => {
    const old = await TestDb.create({ stopBefore: MIGRATION });
    try {
      const [b] = await old.admin<{ id: string }>("insert into public.businesses (slug, name, customer_enrollment_open) values ('negocio-ejemplo', 'Previo', true) returning id");
      await old.admin("insert into public.branches (business_id, slug, name) values ($1, 'centro', 'Centro')", [b.id]);
      const [p] = await old.admin<{ id: string }>("insert into public.products (business_id, name, category, price_cents, eligible_for_stamp) values ($1, 'Corte', 'General', 12000, true) returning id", [b.id]);
      const [k] = await old.admin<{ id: string }>("insert into public.campaigns (business_id, name) values ($1, 'Previo') returning id", [b.id]);
      await old.admin("insert into public.campaign_versions (campaign_id, business_id, version, name, reward_description, stamps_required, reward_cap_kind, min_seconds_between_earns) values ($1, $2, 1, 'Previo', 'Un corte', 1, 'min_eligible_item_in_completing_ticket', 0)", [k.id, b.id]);
      const staff = await old.createStaff("manager", { businessId: b.id });
      const [br] = await old.admin<{ id: string }>("select id from public.branches");
      const c = await old.createCustomer();
      const items = JSON.stringify([{ product_id: p.id, quantity: 1 }]);
      const earn = () => old.rpc(staff.userId, "record_earn", [br.id, idemKey(), ticketHash(), items, null, c.cardId, null]);
      const first = await earn();
      expect(first).toMatchObject({ ok: true, rewards_issued: 1 });
      await expect(old.rpc(staff.userId, "add_stamp", [br.id, sha256("x"), 1, idemKey()])).rejects.toThrow(/does not exist/);

      const functions = `select p.oid::regprocedure::text as f, coalesce(p.proacl::text, '') as acl
        from pg_proc p where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace) order by 1`;
      const data = "select (select jsonb_agg(to_jsonb(e) order by e.id) from public.ledger_events e) as events, (select jsonb_agg(to_jsonb(l) order by l.id) from public.loyalty_cards l) as cards";
      const before = await old.admin<{ f: string; acl: string }>(functions);
      const rows = await old.admin(data);
      await old.applyMigration(MIGRATION);
      const after = new Map((await old.admin<{ f: string; acl: string }>(functions)).map((r) => [r.f, r.acl]));
      for (const { f, acl } of before) expect([f, after.get(f)]).toEqual([f, acl]);
      expect([...after.keys()].filter((f) => !before.some((r) => r.f === f)).sort()).toEqual([
        "add_stamp(uuid,text,integer,text)", "private.replay_stamp(ledger_events,text)", "private.reward_texts(uuid)",
      ]);
      expect(await old.admin(data)).toEqual(rows);

      // Lo ganado antes se canjea y se revierte igual, con su tope.
      const scan = await old.scanToken(c.userId, c.cardId, "redeem");
      expect(await old.rpc(staff.userId, "redeem_reward", [br.id, idemKey(), scan])).toMatchObject({ ok: true, reward_value_cap_cents: 12000, reward_conditions: null });
      const second = await earn();
      expect(await old.rpc(staff.userId, "reverse_ledger_event", [second.event_id, "Compra anulada", idemKey()])).toMatchObject({ ok: true, rewards_balance: 0 });
      expect(await old.card(c.cardId)).toEqual({ stamps_balance: 0, rewards_balance: 0, consistent: true });
    } finally {
      await old.close();
    }
  });

  test("las funciones internas no se pueden llamar y todas fijan su search_path", async () => {
    const rows = await db.admin<{ proname: string; ok: boolean; open: boolean }>(
      `select p.proname, coalesce(p.proconfig @> array['search_path=""'], false) as ok,
              has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute') as open
       from pg_proc p where p.proname in ('add_stamp', 'replay_stamp', 'reward_texts', 'issue_rewards') order by 1`);
    expect(rows).toEqual([
      { proname: "add_stamp", ok: true, open: true }, { proname: "issue_rewards", ok: true, open: false },
      { proname: "replay_stamp", ok: true, open: false }, { proname: "reward_texts", ok: true, open: false },
    ]);
  });
});
