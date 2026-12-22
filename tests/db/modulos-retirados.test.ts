import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { IDS, TestDb, idemKey, sha256, ticketHash } from "./harness";

/** ADR-035: caja, inventario y finanzas ya no se ejecutan desde la API; la lealtad sigue igual. */
const RETIRED: Record<string, string> = {
  record_pos_sale: "uuid, uuid, text, jsonb",
  pos_catalog: "uuid",
  pos_sales_report: "uuid, uuid",
  inventory_overview: "uuid",
  upsert_stock_item: "uuid, text, text",
  change_stock_item_unit: "uuid, uuid, text, text",
  set_product_recipe: "uuid, uuid, jsonb",
  adjust_stock: "uuid, uuid, numeric, numeric, text",
  import_stock_count: "uuid, jsonb",
  import_sales: "uuid, uuid, text, jsonb",
  delete_sales_import: "uuid",
  add_expenses: "uuid, jsonb",
  delete_expense: "uuid",
  generate_demo_finance: "uuid, integer",
  clear_demo_finance: "uuid",
  finance_dashboard: "uuid, date, date, boolean",
  finance_records: "uuid",
  set_product_cost: "uuid, uuid, integer",
  operations_dashboard: "uuid, uuid",
};
const MIGRATION = "20261222100000_retirar_modulos_cafeteria.sql";

let db: TestDb;
let owner: { userId: string };

beforeAll(async () => {
  db = await TestDb.create();
  owner = await db.createStaff("owner");
});
afterAll(async () => {
  await db?.close();
});

/** Llamada con los tipos exactos: un error de permiso no se confunde con "la función no existe". */
const call = (fn: string) => `select public.${fn}(${RETIRED[fn].split(", ").map((type) => `null::${type}`).join(", ")})`;

describe("RPC retiradas", () => {
  test.each(Object.keys(RETIRED))("%s: sin permiso para owner con aal2 ni para anon", async (fn) => {
    const denied = new RegExp(`permission denied for function ${fn}`);
    await expect(db.as(owner.userId, call(fn), [], "aal2")).rejects.toThrow(denied);
    await expect(db.as(null, call(fn))).rejects.toThrow(denied);
  });

  test("no queda ninguna sobrecarga ejecutable y las funciones no se borraron", async () => {
    const rows = await db.admin<{ name: string; args: string; app: boolean }>(
      `select p.proname as name, oidvectortypes(p.proargtypes) as args,
         has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute') as app
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = any($1::text[])`,
      [Object.keys(RETIRED)],
    );
    expect(Object.fromEntries(rows.map((r) => [r.name, r.args]))).toEqual(RETIRED);
    expect(rows).toHaveLength(Object.keys(RETIRED).length);
    expect(rows.filter((r) => r.app)).toEqual([]);
  });

  test("la migración solo quita permisos: antes authenticated los tenía y los datos no cambian", async () => {
    const before = await TestDb.create({ stopBefore: MIGRATION });
    try {
      const [{ id }] = await before.admin<{ id: string }>("insert into public.businesses (slug, name) values ('antes', 'Antes') returning id");
      await before.admin("insert into public.stock_items (business_id, name, unit) values ($1, 'Insumo guardado', 'pieza')", [id]);
      const granted = async () => (await before.admin<{ n: number }>(
        `select count(*)::int as n from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public' and p.proname = any($1::text[]) and has_function_privilege('authenticated', p.oid, 'execute')`,
        [Object.keys(RETIRED)],
      ))[0].n;
      expect(await granted()).toBe(Object.keys(RETIRED).length);
      await before.applyMigration(MIGRATION);
      expect(await granted()).toBe(0);
      expect(await before.admin("select name from public.stock_items where business_id = $1", [id])).toEqual([{ name: "Insumo guardado" }]);
    } finally {
      await before.close();
    }
  });
});

describe("la lealtad sigue funcionando", () => {
  test("sello, recompensa y canje", async () => {
    const barista = await db.createStaff("barista");
    const customer = await db.createCustomer();
    const items = JSON.stringify([{ product_id: await db.productId("Americano (ejemplo)"), quantity: 1 }]);

    const hold = sha256(`hold-${customer.cardId}`);
    const token = await db.scanToken(customer.userId, customer.cardId);
    expect(await db.rpc(barista.userId, "staff_claim_card", [IDS.branch, token, hold])).toMatchObject({ ok: true });
    expect(await db.rpc(barista.userId, "record_earn", [IDS.branch, idemKey(), ticketHash(), items, hold, null, null]))
      .toMatchObject({ ok: true, stamps_balance: 1 });

    expect(await db.rpc(owner.userId, "adjust_stamps", [customer.cardId, 8, "Completa la tarjeta de prueba", idemKey()], "aal2"))
      .toMatchObject({ ok: true, rewards_issued: 1 });
    const redeem = await db.scanToken(customer.userId, customer.cardId, "redeem");
    expect(await db.rpc(barista.userId, "redeem_reward", [IDS.branch, idemKey(), redeem])).toMatchObject({ ok: true, rewards_balance: 0 });
    expect(await db.card(customer.cardId)).toMatchObject({ stamps_balance: 0, rewards_balance: 0, consistent: true });
  });

  test("catálogo, resumen y bitácora de administración", async () => {
    const created = await db.rpc(owner.userId, "upsert_product_variant", [IDS.business, null, "Producto genérico", null, "General", 5000, null, true, true], "aal2");
    expect(created.ok).toBe(true);
    expect((await db.rpc(owner.userId, "bulk_upsert_product_variants", [IDS.business,
      JSON.stringify([{ name: "Producto importado", category: "General", price_cents: 100, eligible: false, active: true }])], "aal2")).ok).toBe(true);
    expect((await db.rpc(owner.userId, "admin_catalog", [IDS.business], "aal2")).ok).toBe(true);
    expect((await db.rpc(owner.userId, "staff_catalog", [IDS.business], "aal2")).ok).toBe(true);
    expect((await db.rpc(owner.userId, "business_summary", [IDS.business], "aal2")).ok).toBe(true);
    expect((await db.rpc(owner.userId, "list_ledger", [IDS.business, null, 10, null], "aal2")).ok).toBe(true);
  });
});
