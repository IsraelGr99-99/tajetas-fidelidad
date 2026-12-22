import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { IDS, TestDb, idemKey, ticketHash } from "./harness";

/**
 * ADR-034: caja (pos), inventario/recetas (inventory) y finanzas (finance) son
 * módulos por negocio. Un negocio sin módulos solo tiene fidelidad.
 */
let db: TestDb;
let bareBusiness: string;
let bareBranch: string;
let bareOwner: { userId: string; staffId: string };
let cafeOwner: { userId: string; staffId: string };

const today = () => new Date().toISOString().slice(0, 10);
const ALL = ["pos", "inventory", "finance"];

/** Llamadas a cada RPC de módulo para un negocio y sucursal dados. */
function moduleCalls(business: string, branch: string): [string, unknown[]][] {
  return [
    ["record_pos_sale", [branch, randomUUID(), "cash", JSON.stringify([{ product_id: randomUUID(), quantity: 1 }])]],
    ["pos_catalog", [branch]],
    ["pos_sales_report", [business, null]],
    ["inventory_overview", [business]],
    ["upsert_stock_item", [business, "Vasos de prueba", "pieza"]],
    ["change_stock_item_unit", [business, randomUUID(), "kg", "convert"]],
    ["set_product_recipe", [business, randomUUID(), "[]"]],
    ["adjust_stock", [branch, randomUUID(), 1, 0, "Conteo"]],
    ["import_stock_count", [branch, "[]"]],
    ["operations_dashboard", [business, null]],
    ["import_sales", [business, branch, "ventas.csv", JSON.stringify([{ sold_on: today(), product_name: "X", quantity: 1, total_cents: 100 }])]],
    ["add_expenses", [business, JSON.stringify([{ spent_on: today(), category: "Renta", amount_cents: 1000 }])]],
    ["generate_demo_finance", [business, 7]],
    ["clear_demo_finance", [business]],
    ["finance_dashboard", [business, today(), today(), true]],
    ["finance_records", [business]],
    ["set_product_cost", [business, randomUUID(), 100]],
  ];
}

async function setModules(business: string, modules: string[]) {
  const [{ r }] = await db.service<{ r: { ok: boolean } }>("select public.set_business_modules($1, $2::text[]) as r", [business, modules]);
  expect(r.ok).toBe(true);
}

beforeAll(async () => {
  db = await TestDb.create();
  [{ id: bareBusiness }] = await db.admin<{ id: string }>("insert into public.businesses (slug, name) values ('barberia-sin-modulos', 'Barbería') returning id");
  [{ id: bareBranch }] = await db.admin<{ id: string }>(
    "insert into public.branches (business_id, slug, name) values ($1, 'centro', 'Centro') returning id",
    [bareBusiness],
  );
  bareOwner = await db.createStaff("owner", { businessId: bareBusiness });
  cafeOwner = await db.createStaff("owner");
});
afterAll(async () => db?.close());

describe("columna enabled_modules", () => {
  test("Café Nómada tiene todos los módulos; un negocio nuevo nace sin módulos", async () => {
    const rows = await db.admin<{ slug: string; enabled_modules: string[] }>(
      "select slug, enabled_modules from public.businesses where id in ($1, $2) order by slug",
      [IDS.business, bareBusiness],
    );
    expect(rows).toEqual([
      { slug: "barberia-sin-modulos", enabled_modules: [] },
      { slug: "cafe-nomada", enabled_modules: ALL },
    ]);
  });

  test("un negocio de demostración nace sin módulos", async () => {
    const demoOwner = await db.createStaff("owner");
    const created = await db.rpc(demoOwner.userId, "create_demo_business", ["demo-modulos", "Demo Módulos", "Principal"], "aal2");
    expect(created.ok).toBe(true);
    const [row] = await db.admin<{ enabled_modules: string[] }>("select enabled_modules from public.businesses where slug = 'demo-modulos'");
    expect(row.enabled_modules).toEqual([]);
  });

  test("solo acepta los valores permitidos", async () => {
    await expect(db.admin("update public.businesses set enabled_modules = array['pos','loyalty'] where id = $1", [bareBusiness]))
      .rejects.toThrow(/businesses_enabled_modules_valid/);
  });

  test("get_staff_context expone los módulos del negocio", async () => {
    const cafe = await db.rpc(cafeOwner.userId, "get_staff_context", []);
    expect((cafe.memberships as { enabled_modules: string[] }[])[0].enabled_modules).toEqual(ALL);
    const bare = await db.rpc(bareOwner.userId, "get_staff_context", []);
    expect((bare.memberships as { enabled_modules: string[] }[])[0].enabled_modules).toEqual([]);
  });
});

describe("negocio sin módulos", () => {
  test.each(moduleCalls("BUSINESS", "BRANCH").map(([fn]) => fn))("%s rechaza con module_disabled", async (fn) => {
    const [, args] = moduleCalls(bareBusiness, bareBranch).find(([name]) => name === fn)!;
    expect(await db.rpc(bareOwner.userId, fn, args)).toMatchObject({ ok: false, code: "module_disabled" });
  });

  test("no escribe nada en las tablas de los módulos", async () => {
    for (const table of ["pos_sales", "stock_items", "stock_balances", "sales_imports", "expenses"]) {
      expect(await db.admin(`select 1 from public.${table} where business_id = $1`, [bareBusiness])).toEqual([]);
    }
  });

  test("solo su propio personal ve module_disabled; el de otro negocio recibe forbidden", async () => {
    expect(await db.rpc(bareOwner.userId, "inventory_overview", [bareBusiness])).toMatchObject({ ok: false, code: "module_disabled" });
    expect(await db.rpc(cafeOwner.userId, "inventory_overview", [bareBusiness])).toMatchObject({ ok: false, code: "forbidden" });
    expect(await db.rpc(cafeOwner.userId, "pos_catalog", [bareBranch])).toMatchObject({ ok: false, code: "forbidden" });
  });

  test("la fidelidad sigue disponible mientras los módulos rechazan", async () => {
    expect(await db.rpc(bareOwner.userId, "finance_records", [bareBusiness])).toMatchObject({ ok: false, code: "module_disabled" });
    expect(await db.rpc(bareOwner.userId, "business_summary", [bareBusiness])).toMatchObject({ ok: true });
    expect(await db.rpc(bareOwner.userId, "admin_catalog", [bareBusiness])).toMatchObject({ ok: true });
  });
});

describe("Café Nómada con módulos", () => {
  test("conserva sus módulos y las consultas de caja, inventario y finanzas funcionan como antes", async () => {
    const [row] = await db.admin<{ enabled_modules: string[] }>("select enabled_modules from public.businesses where id = $1", [IDS.business]);
    expect(row.enabled_modules).toEqual(ALL);
    for (const [fn, args] of [
      ["pos_catalog", [IDS.branch]],
      ["pos_sales_report", [IDS.business, null]],
      ["inventory_overview", [IDS.business]],
      ["operations_dashboard", [IDS.business, null]],
      ["finance_records", [IDS.business]],
      ["finance_dashboard", [IDS.business, today(), today(), true]],
    ] as [string, unknown[]][]) {
      expect(await db.rpc(cafeOwner.userId, fn, args), fn).toMatchObject({ ok: true });
    }
    expect(await db.rpc(cafeOwner.userId, "upsert_stock_item", [IDS.business, "Vasos módulos", "pieza"])).toMatchObject({ ok: true });
  });
});

describe("cambio de la bandera", () => {
  test("ni el dueño ni anon pueden cambiar los módulos", async () => {
    await expect(db.as(bareOwner.userId, "select public.set_business_modules($1, array['pos'])", [bareBusiness], "aal2"))
      .rejects.toThrow(/permission denied/);
    await expect(db.as(null, "select public.set_business_modules($1, array['pos'])", [bareBusiness])).rejects.toThrow(/permission denied/);
    await expect(db.as(bareOwner.userId, "update public.businesses set enabled_modules = array['pos'] where id = $1", [bareBusiness], "aal2"))
      .rejects.toThrow(/permission denied/);
    const [row] = await db.admin<{ enabled_modules: string[] }>("select enabled_modules from public.businesses where id = $1", [bareBusiness]);
    expect(row.enabled_modules).toEqual([]);
  });

  test("service_role valida, normaliza y audita el cambio", async () => {
    const [{ r: bad }] = await db.service<{ r: object }>("select public.set_business_modules($1, array['nomina']) as r", [bareBusiness]);
    expect(bad).toMatchObject({ ok: false, code: "invalid_request" });
    const [{ r }] = await db.service<{ r: object }>("select public.set_business_modules($1, array['pos','pos']) as r", [bareBusiness]);
    expect(r).toMatchObject({ ok: true, enabled_modules: ["pos"] });
    expect(await db.rpc(bareOwner.userId, "pos_sales_report", [bareBusiness, null])).toMatchObject({ ok: true });
    expect(await db.rpc(bareOwner.userId, "inventory_overview", [bareBusiness])).toMatchObject({ code: "module_disabled" });
    const audit = await db.admin("select 1 from public.audit_log where business_id = $1 and action = 'business.set_modules'", [bareBusiness]);
    expect(audit.length).toBe(1);
    await setModules(bareBusiness, []);
  });

  test("al apagar los módulos de Café Nómada, sus RPC rechazan y los datos se conservan", async () => {
    await db.rpc(cafeOwner.userId, "import_sales", [IDS.business, IDS.branch, "apagado.csv",
      JSON.stringify([{ sold_on: today(), product_name: "Cold brew", quantity: 1, total_cents: 6800 }])]);
    await db.rpc(cafeOwner.userId, "add_expenses", [IDS.business, JSON.stringify([{ spent_on: today(), category: "Renta", amount_cents: 5000 }])]);
    const [{ id: importId }] = await db.admin<{ id: string }>("select id from public.sales_imports where business_id = $1 limit 1", [IDS.business]);
    const [{ id: expenseId }] = await db.admin<{ id: string }>("select id from public.expenses where business_id = $1 limit 1", [IDS.business]);

    await setModules(IDS.business, []);
    try {
      for (const [fn, args] of [...moduleCalls(IDS.business, IDS.branch), ["delete_sales_import", [importId]], ["delete_expense", [expenseId]]] as [string, unknown[]][]) {
        expect(await db.rpc(cafeOwner.userId, fn, args), fn).toMatchObject({ ok: false, code: "module_disabled" });
      }
      expect(await db.admin("select 1 from public.sales_imports where id = $1", [importId])).toHaveLength(1);
      expect(await db.admin("select 1 from public.expenses where id = $1", [expenseId])).toHaveLength(1);
    } finally {
      await setModules(IDS.business, ALL);
    }
    expect(await db.rpc(cafeOwner.userId, "delete_expense", [expenseId])).toMatchObject({ ok: true });
  });

  test("con caja apagada, la barra suma sellos con el QR del cliente", async () => {
    await setModules(IDS.business, []);
    try {
      const barista = await db.createStaff("barista");
      const c = await db.createCustomer();
      const token = await db.scanToken(c.userId, c.cardId);
      const items = JSON.stringify([{ product_id: await db.productId("Americano (ejemplo)"), quantity: 1 }]);
      const r = await db.rpc(barista.userId, "record_earn", [IDS.branch, idemKey(), ticketHash(), items, token, null, null]);
      expect(r).toMatchObject({ ok: true });
      expect((await db.card(c.cardId)).stamps_balance).toBe(1);
      expect(await db.rpc(barista.userId, "pos_catalog", [IDS.branch])).toMatchObject({ code: "module_disabled" });
    } finally {
      await setModules(IDS.business, ALL);
    }
  });
});

type ContextMembership = { business_id: string; role: string; mfa_pending: boolean; mfa_enrolled: boolean; enabled_modules: string[] };

describe("get_staff_context conserva MFA (ADR-032) y agrega módulos (ADR-034)", () => {
  const membershipOf = async (userId: string, aal: "aal1" | "aal2") => {
    const r = await db.rpc(userId, "get_staff_context", [], aal);
    return (r.memberships as ContextMembership[]).find((m) => m.business_id === IDS.business)!;
  };

  test("devuelve mfa_pending, mfa_enrolled y enabled_modules", async () => {
    const m = await membershipOf(cafeOwner.userId, "aal2");
    expect(Object.keys(m)).toEqual(expect.arrayContaining(["mfa_pending", "mfa_enrolled", "enabled_modules"]));
    expect(m).toMatchObject({ mfa_pending: false, mfa_enrolled: true, enabled_modules: expect.arrayContaining(ALL) });
  });

  test("owner/admin sin aal2 quedan con mfa_pending; manager y barista no", async () => {
    expect(await membershipOf(cafeOwner.userId, "aal1")).toMatchObject({ mfa_pending: true, mfa_enrolled: true, enabled_modules: expect.arrayContaining(ALL) });
    const admin = await db.createStaff("admin");
    expect(await membershipOf(admin.userId, "aal1")).toMatchObject({ mfa_pending: true, mfa_enrolled: true });
    const sinFactor = await db.createStaff("owner", { mfa: false });
    expect(await membershipOf(sinFactor.userId, "aal2")).toMatchObject({ mfa_pending: true, mfa_enrolled: false });
    const barista = await db.createStaff("barista");
    expect(await membershipOf(barista.userId, "aal1")).toMatchObject({ mfa_pending: false, mfa_enrolled: false, enabled_modules: expect.arrayContaining(ALL) });
  });
});

describe("envolturas de módulos con verificación en dos pasos obligatoria", () => {
  test("owner/admin sin aal2 reciben forbidden, no module_disabled, aunque el módulo esté apagado", async () => {
    const admin = await db.createStaff("admin", { businessId: bareBusiness });
    const sinFactor = await db.createStaff("owner", { businessId: bareBusiness, mfa: false });
    for (const [userId, aal] of [[bareOwner.userId, "aal1"], [admin.userId, "aal1"], [sinFactor.userId, "aal2"]] as const) {
      for (const [fn, args] of moduleCalls(bareBusiness, bareBranch)) {
        expect(await db.rpc(userId, fn, args, aal), `${fn} ${aal}`).toMatchObject({ ok: false, code: "forbidden" });
      }
    }
  });

  test("con aal2 se comportan como antes: module_disabled si está apagado, y funcionan si está encendido", async () => {
    expect(await db.rpc(bareOwner.userId, "inventory_overview", [bareBusiness], "aal2")).toMatchObject({ ok: false, code: "module_disabled" });
    expect(await db.rpc(cafeOwner.userId, "inventory_overview", [IDS.business], "aal2")).toMatchObject({ ok: true });
    expect(await db.rpc(cafeOwner.userId, "pos_catalog", [IDS.branch], "aal2")).toMatchObject({ ok: true });
    expect(await db.rpc(cafeOwner.userId, "inventory_overview", [IDS.business], "aal1")).toMatchObject({ ok: false, code: "forbidden" });
    expect(await db.rpc(cafeOwner.userId, "pos_catalog", [IDS.branch], "aal1")).toMatchObject({ ok: false, code: "forbidden" });
  });

  test("un barista del negocio sin módulos sí ve module_disabled en caja; sin aal2 no aplica a su rol", async () => {
    const barista = await db.createStaff("barista", { businessId: bareBusiness });
    expect(await db.rpc(barista.userId, "pos_catalog", [bareBranch], "aal1")).toMatchObject({ ok: false, code: "module_disabled" });
  });
});
