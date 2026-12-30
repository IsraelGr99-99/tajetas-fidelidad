import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { IDS, type Json, TestDb, idemKey, sha256, ticketHash } from "./harness";

const MIGRATION = "20270101110000_recompensas_y_sellos_visibles.sql";

let db: TestDb;
let owner: string;
let barista: string;
let americano: string;

beforeAll(async () => {
  db = await TestDb.create();
  americano = await db.productId("Americano (ejemplo)");
  owner = (await db.createStaff("owner", { branchAccess: false })).userId;
  barista = (await db.createStaff("barista")).userId;
});
afterAll(async () => {
  await db?.close();
});

const hold = () => sha256(`hold-${crypto.randomUUID()}`);

/** Publica una regla nueva; sin espera entre compras para poder encadenarlas. */
async function publish(rules: { reward: string; required: number; perPurchase?: number; perDay?: number; wait?: number }) {
  const r = await db.rpc(owner, "publish_campaign_version", [
    IDS.campaign,
    JSON.stringify({
      name: "Tarjeta de sellos",
      rewardDescription: rules.reward,
      stampsRequired: rules.required,
      stampsPerPurchase: rules.perPurchase ?? 1,
      rewardCap: { kind: "fixed", maxCents: 5000 },
      minSecondsBetweenEarns: rules.wait ?? 0,
      maxEarnsPerDay: rules.perDay ?? 20,
    }),
    "Cambio de regla de prueba",
  ]);
  expect(r.ok).toBe(true);
}

type Customer = { userId: string; cardId: string };
async function claim(c: Customer, purpose: "identify" | "redeem" = "identify") {
  const h = hold();
  const r = await db.rpc(barista, "staff_claim_card", [IDS.branch, await db.scanToken(c.userId, c.cardId, purpose), h]);
  expect(r.ok).toBe(true);
  return { r, h };
}
const earn = (h: string, quantity: number, key = idemKey(), ticket = ticketHash()) =>
  db.rpc(barista, "record_earn", [IDS.branch, key, ticket, JSON.stringify([{ product_id: americano, quantity }]), h, null, null]);
const descriptions = (r: Json) => (r.pending_rewards as { reward_description: string }[]).map((p) => p.reward_description);
const snapshot = async (cardId: string) =>
  (await db.service<{ r: Json }>("select public.wallet_card_snapshot($1) as r", [cardId]))[0].r;

describe("sellos que anuncia la barra", () => {
  test("con regla de 3 sellos, lo anunciado para cada cantidad es lo que se registra", async () => {
    await publish({ reward: "Un corte", required: 4, perPurchase: 3 });
    // [saldo inicial, productos]: sin completar, justo al completar, con sobrante y con más productos que el máximo.
    for (const [start, units] of [[0, 1], [0, 2], [0, 5], [1, 3], [2, 3], [3, 3]]) {
      const c = await db.createCustomer();
      if (start) await db.rpc(owner, "adjust_stamps", [c.cardId, start, "Saldo inicial de prueba", idemKey()]);
      const { r, h } = await claim(c);
      const preview = r.earn_preview as Json[];
      expect(preview).toHaveLength(3);
      const said = preview[Math.min(units, preview.length) - 1];
      const done = await earn(h, units);
      expect({ start, units, ...said }).toEqual({
        start, units,
        stamps_added: done.stamps_added, reward_issued: done.rewards_issued === 1, stamps_balance: done.stamps_balance,
      });
      expect((await db.card(c.cardId)).consistent).toBe(true);
    }
  });

  test("si sobran más sellos que una tarjeta entera, solo se anuncia una recompensa", async () => {
    await publish({ reward: "Un corte", required: 10 });
    const c = await db.createCustomer();
    await db.rpc(owner, "adjust_stamps", [c.cardId, 9, "Saldo inicial de prueba", idemKey()]);
    await publish({ reward: "Un corte", required: 3 });
    const { r, h } = await claim(c);
    expect(r.earn_preview).toEqual([{ stamps_added: 1, reward_issued: true, stamps_balance: 7 }]);
    expect(await earn(h, 1)).toMatchObject({ rewards_issued: 1, stamps_balance: 7 });
  });

  test("avisa del máximo diario y de la espera con el mismo criterio que rechaza la compra", async () => {
    await publish({ reward: "Un corte", required: 9, perDay: 2 });
    const c = await db.createCustomer();
    const first = await claim(c);
    expect(first.r.earn_limit).toEqual({ max_per_day: 2, earned_today: 0, blocked: null, retry_after_seconds: 0 });
    expect((await earn(first.h, 1)).ok).toBe(true);
    const second = await claim(c);
    expect(second.r.earn_limit).toMatchObject({ earned_today: 1, blocked: null });
    expect((await earn(second.h, 1)).ok).toBe(true);
    const third = await claim(c);
    expect(third.r.earn_limit).toMatchObject({ earned_today: 2, blocked: "daily_limit" });
    expect(await earn(third.h, 1)).toMatchObject({ code: "daily_limit" });

    await publish({ reward: "Un corte", required: 9, perDay: 20, wait: 600 });
    const soon = await claim(c);
    expect(soon.r.earn_limit).toMatchObject({ blocked: "too_soon" });
    expect((soon.r.earn_limit as Json).retry_after_seconds).toBeGreaterThan(0);
    expect(await earn(soon.h, 1)).toMatchObject({ code: "too_soon" });
  });
});

describe("recompensas ganadas con reglas distintas", () => {
  test("cliente, personal y Wallet ven la versión ganada, en el orden en que se canjean", async () => {
    await publish({ reward: "Recompensa VIEJA", required: 2, perPurchase: 2 });
    const c = await db.createCustomer();
    const visit = await claim(c);
    expect(await earn(visit.h, 2)).toMatchObject({ rewards_issued: 1 });
    await publish({ reward: "Recompensa INTERMEDIA", required: 2, perPurchase: 2 });
    await earn((await claim(c)).h, 2);
    await publish({ reward: "Recompensa NUEVA", required: 5 });

    const order = ["Recompensa VIEJA", "Recompensa INTERMEDIA"];
    const mine = await db.rpc(c.userId, "get_my_card", ["negocio-ejemplo"]);
    expect(descriptions(mine)).toEqual(order);
    expect(mine.campaign).toMatchObject({ reward_description: "Recompensa NUEVA", stamps_required: 5, stamps_per_purchase: 1, max_earns_per_day: 20 });
    expect(await db.rpc(c.userId, "my_card_status", [c.cardId, null])).toMatchObject({ next_reward_description: "Recompensa VIEJA", stamps_required: 5 });
    expect(descriptions(await snapshot(c.cardId))).toEqual(order);
    expect((await snapshot(c.cardId)).reward_description).toBe("Recompensa NUEVA");

    // En una visita se anuncia la regla vigente para los sellos nuevos, sin ocultar lo ya ganado.
    const identify = await claim(c);
    expect(identify.r.reward_description).toBe("Recompensa NUEVA");
    expect(descriptions(identify.r)).toEqual(order);

    // Lo primero de la lista es lo que la base descuenta, hasta agotarla.
    for (const expected of order) {
      const { r, h } = await claim(c, "redeem");
      expect(r.reward_description).toBe(expected);
      expect(descriptions(r)[0]).toBe(expected);
      expect(await db.rpc(barista, "redeem_reward", [IDS.branch, idemKey(), h])).toMatchObject({ ok: true, reward_description: expected });
      expect(await db.rpc(c.userId, "my_card_status", [c.cardId, null])).toMatchObject({
        last_change: { kind: "redeem", stamps_added: 0, reward_issued: false, reward_description: expected },
      });
    }
    expect(descriptions(await db.rpc(c.userId, "get_my_card", ["negocio-ejemplo"]))).toEqual([]);
    expect((await db.card(c.cardId)).consistent).toBe(true);
  });

  test("un canje revertido vuelve a su lugar y una recompensa anulada desaparece", async () => {
    await publish({ reward: "Primera", required: 1 });
    const c = await db.createCustomer();
    await earn((await claim(c)).h, 1);
    await publish({ reward: "Segunda", required: 1 });
    const ticket = await earn((await claim(c)).h, 1);
    const redeemed = await db.rpc(barista, "redeem_reward", [IDS.branch, idemKey(), (await claim(c, "redeem")).h]);
    expect(descriptions(await db.rpc(c.userId, "get_my_card", ["negocio-ejemplo"]))).toEqual(["Segunda"]);
    await db.rpc(owner, "reverse_ledger_event", [redeemed.event_id, "Canje por error", idemKey()]);
    expect(descriptions(await db.rpc(c.userId, "get_my_card", ["negocio-ejemplo"]))).toEqual(["Primera", "Segunda"]);
    // Anular la compra quita una recompensa pendiente: la lista sigue cuadrando con el saldo.
    expect((await db.rpc(owner, "reverse_ledger_event", [ticket.event_id, "Compra devuelta", idemKey()])).ok).toBe(true);
    const mine = await db.rpc(c.userId, "get_my_card", ["negocio-ejemplo"]);
    expect(descriptions(mine)).toHaveLength((mine.card as Json).rewards_balance as number);
  });

  test("el estado en vivo informa los sellos sumados y la recompensa ganada, siempre igual", async () => {
    await publish({ reward: "Un corte", required: 4, perPurchase: 3 });
    // La compra y su recompensa comparten fecha; varias tarjetas descartan un acierto por azar.
    for (let i = 0; i < 6; i += 1) {
      const c = await db.createCustomer();
      await earn((await claim(c)).h, 3);
      expect(await db.rpc(c.userId, "my_card_status", [c.cardId, null])).toMatchObject({
        next_reward_description: null,
        last_change: { kind: "earn", stamps_added: 3, reward_issued: false, reward_description: null },
      });
      await earn((await claim(c)).h, 3);
      expect(await db.rpc(c.userId, "my_card_status", [c.cardId, null])).toMatchObject({
        stamps_balance: 2, last_event: { event_type: "reward_issued" },
        last_change: { kind: "earn", stamps_added: 3, reward_issued: true, reward_description: "Un corte" },
      });
    }
  });
});

describe("permisos y compatibilidad", () => {
  test("una tarjeta ajena responde igual que una inexistente y no revela nada", async () => {
    const c = await db.createCustomer();
    const other = await db.createCustomer();
    const foreign = await db.rpc(other.userId, "my_card_status", [c.cardId, null]);
    expect(foreign).toEqual({ ok: false, code: "card_not_found" });
    expect(await db.rpc(other.userId, "my_card_status", [crypto.randomUUID(), null])).toEqual(foreign);
    await expect(db.as(null, "select public.my_card_status($1, null)", [c.cardId])).rejects.toThrow(/permission denied/);
  });

  test("las funciones internas no se pueden llamar y todas fijan su search_path", async () => {
    const c = await db.createCustomer();
    for (const user of [c.userId, barista, null]) {
      for (const fn of ["pending_rewards", "pending_rewards_json", "next_available_reward"]) {
        await expect(db.as(user, `select private.${fn}($1)`, [c.cardId])).rejects.toThrow(/permission denied/);
      }
    }
    const rows = await db.admin<{ proname: string; ok: boolean; open: boolean }>(
      `select p.proname, coalesce(p.proconfig @> array['search_path=""'], false) as ok,
              has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute') as open
       from pg_proc p where p.proname in ('pending_rewards', 'pending_rewards_json', 'next_available_reward', 'earn_preview', 'earn_limit')`,
    );
    expect(rows).toHaveLength(5);
    for (const row of rows) expect(row).toMatchObject({ ok: true, open: false });
  });

  test("no cambia firmas, permisos, movimientos ni saldos existentes", async () => {
    const old = await TestDb.create({ stopBefore: MIGRATION });
    try {
      const functions = `select p.oid::regprocedure::text as f, coalesce(p.proacl::text, '') as acl
        from pg_proc p where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace) order by 1`;
      const before = await old.admin<{ f: string; acl: string }>(functions);
      const state = "select (select count(*) from public.ledger_events)::int as events, (select count(*) from public.loyalty_cards)::int as cards";
      const counts = await old.admin(state);
      await old.applyMigration(MIGRATION);
      const after = new Map((await old.admin<{ f: string; acl: string }>(functions)).map((r) => [r.f, r.acl]));
      for (const { f, acl } of before) expect([f, after.get(f)]).toEqual([f, acl]);
      expect(after.size).toBe(before.length + 4);
      expect(await old.admin(state)).toEqual(counts);
    } finally {
      await old.close();
    }
  });
});
