import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { IDS, TestDb, idemKey, sha256 } from "./harness";

let db: TestDb;
beforeAll(async () => { db = await TestDb.create(); });
afterAll(async () => { await db?.close(); });

describe("visita con folio de ticket", () => {
  test("acredita una sola vez aunque se reintente la misma operación", async () => {
    const staff = await db.createStaff("barista");
    const customer = await db.createCustomer();
    const lines = JSON.stringify([{ product_id: await db.productId("Americano (ejemplo)"), quantity: 1 }]);

    const hold = sha256(`hold-${randomUUID()}`);
    const token = await db.scanToken(customer.userId, customer.cardId);
    expect(await db.rpc(staff.userId, "staff_claim_card", [IDS.branch, token, hold])).toMatchObject({ ok: true, purpose: "identify" });
    const reference = sha256(`folio-${randomUUID()}`);
    const earnKey = idemKey();
    const earn = await db.rpc(staff.userId, "record_earn", [IDS.branch, earnKey, reference, lines, hold, null, null]);
    expect(earn).toMatchObject({ ok: true, replayed: false, stamps_balance: 1 });
    expect(await db.rpc(staff.userId, "record_earn", [IDS.branch, earnKey, reference, lines, hold, null, null]))
      .toMatchObject({ ok: true, replayed: true, stamps_balance: 1 });

    const [saved] = await db.admin<{ n: number }>("select count(*)::integer as n from public.purchases where reference_hash = $1", [reference]);
    expect(saved.n).toBe(1);
  });
});
