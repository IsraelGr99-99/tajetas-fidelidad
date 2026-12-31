import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { IDS, TestDb, idemKey, sha256 } from "./harness";

let db: TestDb;
beforeAll(async () => { db = await TestDb.create(); });
afterAll(async () => { await db?.close(); });

describe("visita completa en la barra", () => {
  test("acredita una sola vez aunque se reintente la misma operación", async () => {
    const staff = await db.createStaff("barista");
    const customer = await db.createCustomer();

    const hold = sha256(`hold-${randomUUID()}`);
    const token = await db.scanToken(customer.userId, customer.cardId);
    expect(await db.rpc(staff.userId, "staff_claim_card", [IDS.branch, token, hold])).toMatchObject({ ok: true, purpose: "identify" });
    const earnKey = idemKey();
    const earn = await db.rpc(staff.userId, "add_stamp", [IDS.branch, hold, 1, earnKey]);
    expect(earn).toMatchObject({ ok: true, replayed: false, stamps_balance: 1 });
    expect(await db.rpc(staff.userId, "add_stamp", [IDS.branch, hold, 1, earnKey]))
      .toMatchObject({ ok: true, replayed: true, stamps_balance: 1 });

    const [saved] = await db.admin<{ n: number }>("select count(*)::integer as n from public.ledger_events where card_id = $1 and event_type = 'earn'", [customer.cardId]);
    expect(saved.n).toBe(1);
  });
});
