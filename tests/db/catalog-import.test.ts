import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { IDS, TestDb } from "./harness";

let db: TestDb;
let owner: { userId: string; staffId: string };
let manager: { userId: string; staffId: string };
let barista: { userId: string; staffId: string };

beforeAll(async () => {
  db = await TestDb.create();
  owner = await db.createStaff("owner", { branchAccess: false });
  manager = await db.createStaff("manager");
  barista = await db.createStaff("barista");
});
afterAll(async () => {
  await db?.close();
});

describe("catálogo por importación", () => {
  test("alta y actualización por nombre (sin importar mayúsculas), con costo", async () => {
    const r = await db.rpc(owner.userId, "bulk_upsert_products", [
      IDS.business,
      JSON.stringify([
        { name: "Cold brew", category: "Bebidas", price_cents: 6800, cost_cents: 1900, eligible: true, active: true },
        { name: "americano (ejemplo)", category: "Bebidas", price_cents: 5200, cost_cents: 1200, eligible: true, active: true },
      ]),
    ]);
    expect(r).toMatchObject({ ok: true, inserted: 1, updated: 1 });
    const [p] = await db.admin<{ price_cents: number; cost_cents: number }>(
      "select price_cents, cost_cents from public.products where name = 'Americano (ejemplo)'",
    );
    expect(p).toEqual({ price_cents: 5200, cost_cents: 1200 });
  });

  test("todo o nada: un renglón inválido no guarda ninguno", async () => {
    const r = await db.rpc(owner.userId, "bulk_upsert_products", [
      IDS.business,
      JSON.stringify([
        { name: "Válido nuevo", category: "Bebidas", price_cents: 5000, eligible: true },
        { name: "X", category: "Bebidas", price_cents: -1 },
      ]),
    ]);
    expect(r).toMatchObject({ ok: false, code: "invalid_rows" });
    expect(await db.admin("select 1 from public.products where name = 'Válido nuevo'")).toEqual([]);
  });

  test("gerente y barista no importan; el costo no es visible para el barista", async () => {
    expect(await db.rpc(manager.userId, "bulk_upsert_products", [IDS.business, "[]"])).toMatchObject({ code: "forbidden" });
    await expect(db.as(barista.userId, "select cost_cents from public.products")).rejects.toThrow(/permission denied/);
    expect((await db.as(barista.userId, "select name from public.products")).length).toBeGreaterThan(0);
    expect(await db.rpc(barista.userId, "admin_catalog", [IDS.business])).toMatchObject({ code: "forbidden" });
  });
});

describe("privilegios", () => {
  test("anon no ejecuta bulk_upsert_products", async () => {
    await expect(db.as(null, "select public.bulk_upsert_products($1, '[]'::jsonb)", [IDS.business])).rejects.toThrow(/permission denied/);
  });
  test("las ventas y gastos ya guardados siguen protegidos: barista no los lee", async () => {
    expect(await db.as(barista.userId, "select id from public.sales_lines")).toEqual([]);
    expect(await db.as(barista.userId, "select id from public.expenses")).toEqual([]);
  });
});
