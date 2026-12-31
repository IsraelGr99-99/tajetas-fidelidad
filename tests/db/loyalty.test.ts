import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { IDS, TestDb, idemKey, randomHash } from "./harness";

let db: TestDb;
let owner: { userId: string; staffId: string };
let barista: { userId: string; staffId: string };
let manager: { userId: string; staffId: string };

beforeAll(async () => {
  db = await TestDb.create();
  owner = await db.createStaff("owner", { branchAccess: false });
  barista = await db.createStaff("barista");
  manager = await db.createStaff("manager");
});
afterAll(async () => {
  await db?.close();
});

const earn = (customer: { userId: string; cardId: string }, opts: { key?: string; staffUserId?: string } = {}) =>
  db.stamp(opts.staffUserId ?? barista.userId, customer, { key: opts.key });

describe("registro de clientes", () => {
  test("se inscribe con correo verificado y no guarda teléfono", async () => {
    const userId = await db.createUser({ email: "Ana@Correo.test" });
    const r = await db.rpc(userId, "enroll_customer", ["negocio-ejemplo", "Ana", "2026-10-23"]);
    expect(r).toMatchObject({ ok: true, already_enrolled: false, stamps_balance: 0, stamps_required: 9 });
    const [c] = await db.admin<{ contact_channel: string; contact_email: string; contact_phone: string | null }>(
      "select contact_channel, contact_email, contact_phone from public.customers where auth_user_id = $1",
      [userId],
    );
    expect(c).toEqual({ contact_channel: "email", contact_email: "ana@correo.test", contact_phone: null });
  });

  test("se inscribe con teléfono verificado (formato E.164)", async () => {
    const userId = await db.createUser({ phone: "522221234567" });
    const r = await db.rpc(userId, "enroll_customer", ["negocio-ejemplo", null, "2026-10-23"]);
    expect(r.ok).toBe(true);
    const [c] = await db.admin<{ contact_phone: string }>("select contact_phone from public.customers where auth_user_id = $1", [userId]);
    expect(c.contact_phone).toBe("+522221234567");
  });

  test("rechaza un canal no verificado", async () => {
    const userId = await db.createUser({ email: "sinverificar@correo.test", verified: false });
    expect(await db.rpc(userId, "enroll_customer", ["negocio-ejemplo", null, "2026-10-23"])).toMatchObject({ ok: false, code: "contact_not_verified" });
  });

  test("inscribirse dos veces devuelve la misma tarjeta", async () => {
    const userId = await db.createUser({ email: "doble@correo.test" });
    const a = await db.rpc(userId, "enroll_customer", ["negocio-ejemplo", null, "2026-10-23"]);
    const b = await db.rpc(userId, "enroll_customer", ["negocio-ejemplo", null, "2026-10-23"]);
    expect(b).toMatchObject({ ok: true, already_enrolled: true, card_id: a.card_id });
  });

  test("anon no puede inscribirse", async () => {
    await expect(db.rpc(null, "enroll_customer", ["negocio-ejemplo", null, "2026-10-23"])).rejects.toThrow(/permission denied/);
  });
});

describe("acreditación de sellos", () => {
  test("una visita suma exactamente un sello", async () => {
    const c = await db.createCustomer();
    expect(await earn(c)).toMatchObject({ ok: true, stamps_added: 1, stamps_balance: 1, rewards_issued: 0 });
    expect((await db.card(c.cardId)).consistent).toBe(true);
  });

  test("reintento con la misma llave de idempotencia no duplica", async () => {
    const c = await db.createCustomer();
    const hold = randomHash();
    const key = idemKey();
    await db.rpc(barista.userId, "staff_claim_card", [IDS.branch, await db.scanToken(c.userId, c.cardId), hold]);
    const first = await db.rpc(barista.userId, "add_stamp", [IDS.branch, hold, 1, key]);
    const replay = await db.rpc(barista.userId, "add_stamp", [IDS.branch, hold, 1, key]);
    expect(replay).toMatchObject({ ok: true, replayed: true, event_id: first.event_id, stamps_balance: 1 });
  });

  test("la misma llave en otra visita es conflicto", async () => {
    const c = await db.createCustomer();
    const key = idemKey();
    await earn(c, { key });
    await db.rewindLastEarn(c.cardId);
    expect(await earn(c, { key })).toMatchObject({ ok: false, code: "idempotency_conflict" });
  });

  test("el código QR es de un solo uso", async () => {
    const c = await db.createCustomer();
    const token = await db.scanToken(c.userId, c.cardId);
    expect((await db.rpc(barista.userId, "staff_claim_card", [IDS.branch, token, randomHash()])).ok).toBe(true);
    expect(await db.rpc(barista.userId, "staff_claim_card", [IDS.branch, token, randomHash()])).toMatchObject({ ok: false, code: "token_invalid" });
  });

  test("un código expirado no sirve", async () => {
    const c = await db.createCustomer();
    const token = await db.scanToken(c.userId, c.cardId);
    await db.admin("update public.scan_tokens set created_at = now() - interval '5 minutes', expires_at = now() - interval '1 second' where token_hash = $1", [token]);
    expect(await db.rpc(barista.userId, "staff_claim_card", [IDS.branch, token, randomHash()])).toMatchObject({ code: "token_invalid" });
  });

  test("respeta la espera mínima entre sellos", async () => {
    const c = await db.createCustomer();
    await earn(c);
    const r = await earn(c);
    expect(r).toMatchObject({ ok: false, code: "too_soon" });
    expect(r.retry_after_seconds).toBeGreaterThan(0);
  });

  test("respeta el máximo diario", async () => {
    const c = await db.createCustomer();
    for (let i = 0; i < 3; i++) {
      expect((await earn(c)).ok).toBe(true);
      await db.rewindLastEarn(c.cardId, 700);
    }
    expect(await earn(c)).toMatchObject({ code: "daily_limit" });
  });

  test("ni barista ni gerente pueden sellar sin el QR del cliente", async () => {
    const c = await db.createCustomer();
    for (const { userId } of [barista, manager]) {
      expect(await db.rpc(userId, "add_stamp", [IDS.branch, null, 1, idemKey()])).toMatchObject({ code: "invalid_request" });
      expect(await db.rpc(userId, "add_stamp", [IDS.branch, randomHash(), 1, idemKey()])).toMatchObject({ code: "token_invalid" });
    }
    expect((await db.card(c.cardId)).stamps_balance).toBe(0);
  });
});

describe("ciclo completo, recompensa, canje y reversos", () => {
  beforeAll(async () => {
    // Versión 2 de la campaña: misma regla pero sin espera para poder simular un ciclo en una prueba.
    const r = await db.rpc(owner.userId, "publish_campaign_version", [
      IDS.campaign,
      JSON.stringify({
        name: "Tarjeta de sellos",
        rewardDescription: "Una recompensa de cortesía",
        stampsRequired: 9,
        stampsPerPurchase: 1,
        rewardCap: { kind: "fixed", maxCents: 7500 },
        minSecondsBetweenEarns: 0,
        maxEarnsPerDay: 20,
      }),
      "Pruebas de ciclo completo",
    ]);
    expect(r).toMatchObject({ ok: true, version: 2 });
  });

  async function fillCard(c: { userId: string; cardId: string }, n: number) {
    // Barista dedicado por tarjeta: el límite de 60 acreditaciones/10 min por empleado es real.
    const staff = await db.createStaff("barista");
    let last: Record<string, unknown> = {};
    for (let i = 0; i < n; i++) {
      last = await earn(c, { staffUserId: staff.userId });
      expect(last.ok).toBe(true);
    }
    return last;
  }

  test("al noveno sello se emite una recompensa con el tope de su regla", async () => {
    const c = await db.createCustomer();
    const r = await fillCard(c, 9);
    expect(r).toMatchObject({ rewards_issued: 1, stamps_balance: 0, rewards_balance: 1 });
    const [rw] = await db.admin<{ reward_value_cap_cents: number }>(
      "select reward_value_cap_cents from public.ledger_events where card_id = $1 and event_type = 'reward_issued'",
      [c.cardId],
    );
    expect(rw.reward_value_cap_cents).toBe(7500);
    expect((await db.card(c.cardId)).consistent).toBe(true);
  });

  test("canje requiere el QR de canje del cliente y no se duplica", async () => {
    const c = await db.createCustomer();
    await fillCard(c, 9);
    const identifyToken = await db.scanToken(c.userId, c.cardId, "identify");
    expect(await db.rpc(barista.userId, "redeem_reward", [IDS.branch, idemKey(), identifyToken])).toMatchObject({ code: "token_invalid" });

    const redeemToken = await db.scanToken(c.userId, c.cardId, "redeem");
    const key = idemKey();
    const r = await db.rpc(barista.userId, "redeem_reward", [IDS.branch, key, redeemToken]);
    expect(r).toMatchObject({ ok: true, rewards_balance: 0, reward_value_cap_cents: 7500 });

    // Reintento con la misma llave: misma respuesta, sin segundo canje.
    expect(await db.rpc(barista.userId, "redeem_reward", [IDS.branch, key, redeemToken])).toMatchObject({ ok: true, replayed: true });
    // Sin recompensas ya no se puede generar QR de canje.
    expect(await db.rpc(c.userId, "issue_scan_token", [c.cardId, "redeem", randomHash(), 120])).toMatchObject({ code: "no_reward_available" });
    expect((await db.card(c.cardId)).consistent).toBe(true);
  });

  test("dos tokens de canje para una sola recompensa: solo uno procede", async () => {
    const c = await db.createCustomer();
    await fillCard(c, 9);
    const t1 = await db.scanToken(c.userId, c.cardId, "redeem");
    const t2 = await db.scanToken(c.userId, c.cardId, "redeem");
    const results = await Promise.all([
      db.rpc(barista.userId, "redeem_reward", [IDS.branch, idemKey(), t1]),
      db.rpc(barista.userId, "redeem_reward", [IDS.branch, idemKey(), t2]),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok)[0]).toMatchObject({ code: "no_reward_available" });
    expect(await db.card(c.cardId)).toMatchObject({ rewards_balance: 0, consistent: true });
  });

  test("revertir una acreditación resta el sello, una sola vez", async () => {
    const c = await db.createCustomer();
    const e = await earn(c, { staffUserId: (await db.createStaff("barista")).userId });
    expect(await db.rpc(manager.userId, "reverse_ledger_event", [e.event_id, "Sello por error", idemKey(), "voided"])).toMatchObject({ ok: true, stamps_balance: 0 });
    expect(await db.rpc(manager.userId, "reverse_ledger_event", [e.event_id, "Otra vez", idemKey(), "voided"])).toMatchObject({
      code: "already_reversed",
    });
  });

  test("revertir el sello que completó el ciclo anula la recompensa no canjeada", async () => {
    const c = await db.createCustomer();
    const last = await fillCard(c, 9);
    const r = await db.rpc(manager.userId, "reverse_ledger_event", [last.event_id, "Devolución del ticket", idemKey(), "refunded"]);
    expect(r).toMatchObject({ ok: true, stamps_balance: 8, rewards_balance: 0 });
    expect((await db.card(c.cardId)).consistent).toBe(true);
  });

  test("si la recompensa ya se canjeó, el reverso exige revisión manual", async () => {
    const c = await db.createCustomer();
    const last = await fillCard(c, 9);
    await db.rpc(barista.userId, "redeem_reward", [IDS.branch, idemKey(), await db.scanToken(c.userId, c.cardId, "redeem")]);
    expect(await db.rpc(manager.userId, "reverse_ledger_event", [last.event_id, "Devolución tardía", idemKey(), "refunded"])).toMatchObject({
      code: "requires_manual_review",
    });
  });

  test("revertir un canje devuelve la recompensa y puede canjearse de nuevo", async () => {
    const c = await db.createCustomer();
    await fillCard(c, 9);
    const red = await db.rpc(barista.userId, "redeem_reward", [IDS.branch, idemKey(), await db.scanToken(c.userId, c.cardId, "redeem")]);
    expect(await db.rpc(manager.userId, "reverse_ledger_event", [red.event_id, "Canje por error", idemKey(), "voided"])).toMatchObject({
      ok: true,
      rewards_balance: 1,
    });
    const again = await db.rpc(barista.userId, "redeem_reward", [IDS.branch, idemKey(), await db.scanToken(c.userId, c.cardId, "redeem")]);
    expect(again).toMatchObject({ ok: true, rewards_balance: 0 });
    expect((await db.card(c.cardId)).consistent).toBe(true);
  });

  test("barista no puede revertir ni ajustar", async () => {
    const c = await db.createCustomer();
    const e = await earn(c, { staffUserId: (await db.createStaff("barista")).userId });
    expect(e.ok).toBe(true);
    expect(await db.rpc(barista.userId, "reverse_ledger_event", [e.event_id, "Intento", idemKey(), "voided"])).toMatchObject({ code: "forbidden" });
    expect(await db.rpc(barista.userId, "adjust_stamps", [c.cardId, 3, "Intento de ajuste", idemKey()])).toMatchObject({ code: "forbidden" });
    expect(await db.rpc(manager.userId, "adjust_stamps", [c.cardId, 3, "Intento de ajuste", idemKey()])).toMatchObject({ code: "forbidden" });
  });

  test("ajuste manual con motivo, sin saldo negativo, y puede completar un ciclo", async () => {
    const c = await db.createCustomer();
    expect(await db.rpc(owner.userId, "adjust_stamps", [c.cardId, -1, "Corrección de saldo", idemKey()])).toMatchObject({
      code: "would_go_negative",
    });
    expect(await db.rpc(owner.userId, "adjust_stamps", [c.cardId, 2, "x", idemKey()])).toMatchObject({ code: "invalid_request" });
    const r = await db.rpc(owner.userId, "adjust_stamps", [c.cardId, 9, "Migración de tarjeta física", idemKey()]);
    expect(r).toMatchObject({ ok: true, rewards_issued: 1, stamps_balance: 0, rewards_balance: 1 });
    const [rw] = await db.admin<{ reward_value_cap_cents: number }>(
      "select reward_value_cap_cents from public.ledger_events where card_id = $1 and event_type = 'reward_issued'",
      [c.cardId],
    );
    expect(rw.reward_value_cap_cents).toBe(7500);
  });

  test("las reglas inválidas de campaña se rechazan y las versiones quedan en historial", async () => {
    expect(
      await db.rpc(owner.userId, "publish_campaign_version", [IDS.campaign, JSON.stringify({ name: "X", stampsRequired: 0 }), "Prueba inválida"]),
    ).toMatchObject({ code: "invalid_rules" });
    expect(await db.rpc(barista.userId, "publish_campaign_version", [IDS.campaign, "{}", "Sin permiso"])).toMatchObject({ code: "forbidden" });
    const versions = await db.admin<{ version: number }>("select version from public.campaign_versions order by version");
    expect(versions.map((v) => v.version)).toEqual([1, 2]);
  });
});

describe("límites por empleado", () => {
  test("un empleado no puede acreditar más de 60 veces en 10 minutos", async () => {
    const staff = await db.createStaff("barista");
    let last: Record<string, unknown> = {};
    for (let i = 0; i < 61; i++) {
      const c = await db.createCustomer();
      last = await earn(c, { staffUserId: staff.userId });
    }
    expect(last).toMatchObject({ ok: false, code: "rate_limited" });
  });
});

describe("aviso de privacidad", () => {
  test("el alta exige versión del aviso y la registra", async () => {
    const userId = await db.createUser({ email: "privacidad@correo.test" });
    expect(await db.rpc(userId, "enroll_customer", ["negocio-ejemplo", null, null])).toMatchObject({ ok: false, code: "invalid_request" });
    expect(await db.rpc(userId, "enroll_customer", ["negocio-ejemplo", null, "v1"])).toMatchObject({ ok: false, code: "invalid_request" });
    expect((await db.rpc(userId, "enroll_customer", ["negocio-ejemplo", null, "2026-10-23"])).ok).toBe(true);
    const [c] = await db.admin<{ privacy_version: string; accepted: boolean }>(
      "select privacy_version, privacy_accepted_at is not null as accepted from public.customers where auth_user_id = $1",
      [userId],
    );
    expect(c).toEqual({ privacy_version: "2026-10-23", accepted: true });
  });

  test("la firma anterior sin aviso ya no existe", async () => {
    const userId = await db.createUser({ email: "firma-vieja@correo.test" });
    await expect(db.rpc(userId, "enroll_customer", ["negocio-ejemplo", null])).rejects.toThrow(/does not exist/);
  });
});
