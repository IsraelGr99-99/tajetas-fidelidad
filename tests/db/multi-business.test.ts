import { afterAll, beforeAll, expect, test } from "vitest";
import { TestDb } from "./harness";

let db: TestDb;

beforeAll(async () => { db = await TestDb.create(); });
afterAll(async () => { await db?.close(); });

test("un cliente puede tener tarjetas independientes y borrar solo una", async () => {
  const [{ id }] = await db.admin<{ id: string }>("insert into public.businesses (slug, name, customer_enrollment_open) values ('reposteria-luna', 'Repostería Luna', true) returning id");
  await db.setSubscription(id);
  const customer = await db.createCustomer();
  const second = await db.rpc(customer.userId, "enroll_customer", ["reposteria-luna", "Cliente", "2026-10-23"]);
  expect(second.ok).toBe(true);
  expect((await db.rpc(customer.userId, "get_my_card", ["negocio-ejemplo"])).card).toMatchObject({ id: customer.cardId });
  expect((await db.rpc(customer.userId, "get_my_card", ["reposteria-luna"])).card).toMatchObject({ id: second.card_id });
  expect(await db.rpc(customer.userId, "delete_my_customer_data", ["negocio-ejemplo", "privacidad"])).toMatchObject({ ok: true });
  expect(await db.rpc(customer.userId, "get_my_card", ["negocio-ejemplo"])).toMatchObject({ ok: false });
  expect((await db.rpc(customer.userId, "get_my_card", ["reposteria-luna"])).card).toMatchObject({ id: second.card_id });
  const remaining = await db.as<{ id: string }>(customer.userId, "select id from public.customers where auth_user_id = $1 and status = 'active'", [customer.userId]);
  expect(remaining).toHaveLength(1);
});
