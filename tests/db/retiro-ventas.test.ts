import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { type Json, TestDb, idemKey, randomHash } from "./harness";

/** ADR-042: retiro del camino de venta, en una migración sin datos y otra destructiva. */
const FUNCTIONS = "20270103100000_retira_funciones_de_venta.sql";
const TABLES = "20270103110000_elimina_tablas_de_venta.sql";
const CONFIRM = "si, tengo respaldo";

const DROPPED_TABLES = [
  "expenses", "nfc_devices", "pos_sale_lines", "pos_sales", "product_categories", "product_recipes", "products", "sales_imports", "sales_lines",
  "stock_balances", "stock_items", "stock_movements", "stock_unit_changes",
];
const DROPPED = [...DROPPED_TABLES, "stock_movements_with_unit"];
const RPCS = [
  "add_expenses", "adjust_stock", "admin_catalog", "bulk_upsert_product_variants", "bulk_upsert_products", "change_stock_item_unit", "clear_demo_finance",
  "delete_expense", "delete_sales_import", "finance_dashboard", "finance_records", "generate_demo_finance", "import_sales", "import_stock_count",
  "inventory_overview", "operations_dashboard", "pos_catalog", "pos_sales_report", "record_earn", "record_pos_sale", "set_product_cost",
  "set_product_image_path", "set_product_recipe", "staff_catalog", "staff_lookup_card", "upsert_product", "upsert_product_category",
  "upsert_product_variant", "upsert_stock_item",
];
const PRIVATE = ["catalog_key", "ensure_product_category", "normalize_product_category", "snapshot_stock_movement_unit"];

const functionNames = async (db: TestDb, names: string[]) => (await db.admin<{ name: string }>(
  "select distinct proname as name from pg_proc where pronamespace in ('public'::regnamespace, 'private'::regnamespace) and proname = any($1::text[]) order by 1", [names],
)).map((r) => r.name);
const tableNames = async (db: TestDb) => (await db.admin<{ name: string }>(
  "select relname as name from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r', 'v') order by 1")).map((r) => r.name);
/** Todas las filas de esas tablas, para comparar el antes y el después. */
async function rows(db: TestDb, tables: string[]) {
  const result: Record<string, unknown> = {};
  for (const table of tables) result[table] = await db.admin(`select to_jsonb(t) as row from public.${table} t order by to_jsonb(t)::text`);
  return result;
}
const confirm = (db: TestDb, value: string) => db.admin("select set_config('loyalty.eliminar_datos_de_venta', $1, false)", [value]);

type Customer = { userId: string; cardId: string };
type Old = {
  db: TestDb; business: string; branch: string; campaign: string; owner: string; manager: string; otherOwner: string; otherBusiness: string;
  /** `rewarded` ganó una recompensa con tope; `pending` tiene un sello; `reversed`, una compra anulada; `redeemed`, una recompensa entregada. */
  rewarded: Customer; pending: Customer; reversed: Customer; redeemed: Customer; events: Record<string, string>;
};

/** Base con historial real del camino anterior: compras con productos, reversos, canjes y recompensas con tope. */
async function oldDatabase(): Promise<Old> {
  const db = await TestDb.create({ storage: true, stopBefore: FUNCTIONS });
  const one = async (sql: string, params: unknown[] = []) => (await db.admin<{ id: string }>(`insert into public.${sql} returning id`, params))[0].id;
  const business = await one("businesses (slug, name, customer_enrollment_open) values ('negocio-ejemplo', 'Con historial', true)");
  const branch = await one("branches (business_id, slug, name) values ($1, 'centro', 'Centro')", [business]);
  const campaign = await one("campaigns (business_id, name) values ($1, 'Programa')", [business]);
  await one(`campaign_versions (campaign_id, business_id, version, name, reward_description, stamps_required, reward_cap_kind, min_seconds_between_earns, max_earns_per_day)
    values ($1, $2, 1, 'Programa', 'Un corte', 2, 'min_eligible_item_in_completing_ticket', 0, 20)`, [campaign, business]);
  const product = await one("products (business_id, name, category, price_cents, eligible_for_stamp) values ($1, 'Corte clásico', 'Servicios', 12000, true)", [business]);
  const manager = (await db.createStaff("manager", { businessId: business })).userId;
  const owner = (await db.createStaff("owner", { businessId: business })).userId;

  const otherBusiness = await one("businesses (slug, name) values ('otro', 'Otro')");
  const otherBranch = await one("branches (business_id, slug, name) values ($1, 'norte', 'Norte')", [otherBusiness]);
  const otherOwner = (await db.createStaff("owner", { businessId: otherBusiness })).userId;
  const item = await one("stock_items (business_id, name, unit) values ($1, 'Insumo', 'g')", [otherBusiness]);
  await db.admin("insert into public.stock_balances (business_id, branch_id, item_id, quantity, minimum) values ($1, $2, $3, 5, 1)", [otherBusiness, otherBranch, item]);
  await one("expenses (business_id, spent_on, category, amount_cents) values ($1, current_date, 'Renta', 100)", [otherBusiness]);
  await one("nfc_devices (business_id, branch_id, public_id, label) values ($1, $2, 'sello_barra_01_xxxxxxxxxxxx', 'Barra')", [business, branch]);

  const events: Record<string, string> = {};
  const buy = async (c: Customer, nfc: string | null = null) => {
    const r = await db.rpc(manager, "record_earn", [
      branch, idemKey(), randomHash(), JSON.stringify([{ product_id: product, quantity: 2 }]), await db.scanToken(c.userId, c.cardId), null, nfc,
    ]);
    if (!r.ok) throw new Error(JSON.stringify(r));
    return r.event_id as string;
  };
  const [rewarded, pending, reversed, redeemed] = [await db.createCustomer(), await db.createCustomer(), await db.createCustomer(), await db.createCustomer()];
  await buy(rewarded, "sello_barra_01_xxxxxxxxxxxx");
  events.rewarded = await buy(rewarded);
  events.pending = await buy(pending);
  events.reversed = await buy(reversed);
  await db.rpc(manager, "reverse_ledger_event", [events.reversed, "Compra anulada", idemKey(), "voided"]);
  await buy(redeemed);
  await buy(redeemed);
  const redeem = await db.rpc(manager, "redeem_reward", [branch, idemKey(), await db.scanToken(redeemed.userId, redeemed.cardId, "redeem")]);
  if (redeem.reward_value_cap_cents !== 12000) throw new Error(JSON.stringify(redeem));
  // El precio de hoy ya no es el de la compra: el historial debe conservar el suyo.
  await db.admin("update public.products set price_cents = 99900, name = 'Corte renombrado' where id = $1", [product]);
  return { db, business, branch, campaign, owner, manager, otherOwner, otherBusiness, rewarded, pending, reversed, redeemed, events };
}

/** Lo que debe seguir funcionando con el historial anterior, después de cualquiera de las dos migraciones. */
async function historyStillWorks(o: Old) {
  const { db } = o;
  const consistent = async () => expect(await db.admin("select id from public.loyalty_cards where not private.verify_card_projection(id)")).toEqual([]);
  await consistent();

  const ledger = async () => (await db.rpc(o.owner, "list_ledger", [o.business, null, 100, null])).events as Json[];
  const find = async (id: string) => (await ledger()).find((e) => e.id === id);
  expect(await find(o.events.pending)).toMatchObject({ purchase_total_cents: 24000, purchase_status: "completed", reversible: true });
  expect(await find(o.events.reversed)).toMatchObject({ purchase_total_cents: 24000, purchase_status: "voided", reversed: true });
  expect((await ledger()).some((e) => e.source === "staff_nfc")).toBe(true);
  expect(await db.admin("select distinct product_name, unit_price_cents, quantity, product_id is not null as has_id from public.purchase_items"))
    .toEqual([{ product_name: "Corte clásico", unit_price_cents: 12000, quantity: 2, has_id: true }]);

  // La recompensa ganada antes conserva su tope para el cliente, Wallet y el canje.
  expect((await db.rpc(o.rewarded.userId, "get_my_card", ["negocio-ejemplo"])).pending_rewards).toMatchObject([{ reward_value_cap_cents: 12000 }]);
  const [wallet] = await db.service<{ r: Json }>("select public.wallet_card_snapshot($1) as r", [o.rewarded.cardId]);
  expect(wallet.r.pending_rewards).toMatchObject([{ reward_value_cap_cents: 12000 }]);
  const redeemed = await db.rpc(o.manager, "redeem_reward", [o.branch, idemKey(), await db.scanToken(o.rewarded.userId, o.rewarded.cardId, "redeem")]);
  expect(redeemed).toMatchObject({ ok: true, reward_value_cap_cents: 12000 });
  // Revertir el canje y luego la compra que la ganó deja un solo sello, y marca la compra.
  expect((await db.rpc(o.manager, "reverse_ledger_event", [redeemed.event_id, "Canje por error", idemKey()])).ok).toBe(true);
  expect(await db.rpc(o.manager, "reverse_ledger_event", [o.events.rewarded, "Compra devuelta", idemKey(), "refunded"])).toMatchObject({ ok: true, stamps_balance: 1, rewards_balance: 0 });
  expect(await find(o.events.rewarded)).toMatchObject({ purchase_status: "refunded", reversed: true });

  // La regla vigente todavía dice "producto más barato": el sello nuevo completa la tarjeta sin tope.
  expect(await db.stamp(o.manager, o.pending, { branch: o.branch })).toMatchObject({ ok: true, rewards_issued: 1 });
  expect((await db.rpc(o.pending.userId, "get_my_card", ["negocio-ejemplo"])).pending_rewards).toMatchObject([{ reward_value_cap_cents: null }]);
  await consistent();
}

async function isolated(o: Old) {
  const { db } = o;
  for (const table of ["customers", "loyalty_cards", "ledger_events", "purchases", "purchase_items", "campaign_versions"]) {
    const count = async (userId: string) => (await db.as(userId, `select 1 from public.${table}`)).length;
    expect({ table, own: (await count(o.owner)) > 0, foreign: await count(o.otherOwner) }).toEqual({ table, own: true, foreign: 0 });
  }
  expect(await db.rpc(o.otherOwner, "business_summary", [o.business])).toMatchObject({ code: "forbidden" });
  expect(await db.rpc(o.otherOwner, "reverse_ledger_event", [o.events.pending, "Intento ajeno", idemKey()])).toMatchObject({ code: "not_found" });
}

/** Lo que queda en la base que nombra algo eliminado. PL/pgSQL no lo comprueba al crear la función. */
async function mentions(db: TestDb, names: string[]) {
  const word = `\\m(${names.join("|")})\\M`;
  return db.admin(`
    select 'función' as kind, oid::regprocedure::text as name from pg_proc
      where pronamespace in ('public'::regnamespace, 'private'::regnamespace) and prosrc ~ $1
    union all select 'política', schemaname || '.' || tablename || '.' || policyname from pg_policies where coalesce(qual, '') || coalesce(with_check, '') ~ $1
    union all select 'vista', viewname from pg_views where schemaname in ('public', 'private') and definition ~ $1
    union all select 'restricción', conrelid::regclass::text || '.' || conname from pg_constraint where pg_get_constraintdef(oid) ~ $1
    union all select 'trigger', tgname from pg_trigger where pg_get_triggerdef(oid) ~ $1`, [word]);
}

describe("sobre una base vacía", () => {
  let db: TestDb;
  beforeAll(async () => { db = await TestDb.create({ seed: false, storage: true }); });
  afterAll(async () => { await db?.close(); });

  test("ambas se aplican sin confirmación y dejan solo lo que usan los sellos", async () => {
    expect(await tableNames(db)).toEqual([
      "audit_log", "branches", "businesses", "campaign_versions", "campaigns", "customers", "ledger_events", "loyalty_cards", "purchase_items", "purchases",
      "scan_tokens", "staff_branch_access", "staff_invitations", "staff_members", "wallet_passes",
    ]);
    expect(await functionNames(db, [...RPCS, ...PRIVATE])).toEqual([]);
  });

  test("ninguna función, política, vista, restricción o trigger nombra algo eliminado", async () => {
    expect(await mentions(db, [...DROPPED, ...RPCS, ...PRIVATE])).toEqual([]);
    // La revisión sí encuentra menciones: una tabla vigente aparece.
    expect((await mentions(db, ["loyalty_cards"])).length).toBeGreaterThan(5);
  });

  test("no queda ningún tipo sin columna que lo use", async () => {
    expect(await db.admin(`select t.typname from pg_type t where t.typnamespace in ('public'::regnamespace, 'private'::regnamespace) and t.typtype in ('e', 'd')
      and not exists (select 1 from pg_attribute a join pg_class c on c.oid = a.attrelid where a.atttypid = t.oid and c.relkind = 'r')`)).toEqual([]);
  });
});

describe("sobre una base con historial", () => {
  let o: Old;
  let tables: string[];
  beforeAll(async () => {
    o = await oldDatabase();
    tables = (await tableNames(o.db)).filter((t) => t !== "stock_movements_with_unit");
  }, 60_000);
  afterAll(async () => { await o?.db.close(); });

  test("retirar las funciones no cambia ninguna fila y cierra la lectura de lo retirado", async () => {
    expect(await functionNames(o.db, RPCS)).toEqual(RPCS);
    const before = await rows(o.db, tables);
    await o.db.applyMigration(FUNCTIONS);
    expect(await rows(o.db, tables)).toEqual(before);
    expect(await functionNames(o.db, RPCS)).toEqual([]);
    for (const userId of [o.owner, o.manager, o.rewarded.userId, null]) {
      for (const table of DROPPED) await expect(o.db.as(userId, `select 1 from public.${table}`)).rejects.toThrow(/permission denied/);
    }
    // Lo único que aún las nombra vive en las propias tablas y se va con ellas.
    const names = (await mentions(o.db, DROPPED_TABLES)).filter((m) => m.kind === "función").map((m) => m.name);
    expect(names).toEqual(["private.ensure_product_category(uuid,text)", "private.snapshot_stock_movement_unit()"]);
  });

  test("con filas, la destructiva falla y no cambia nada: sin confirmar o con otro texto", async () => {
    const before = await rows(o.db, tables);
    const schema = () => o.db.admin("select conrelid::regclass::text as t, conname, pg_get_constraintdef(oid) as def from pg_constraint order by 1, 2");
    const constraints = await schema();
    for (const value of ["", "true", "si"]) {
      await confirm(o.db, value);
      await expect(o.db.applyMigration(TABLES)).rejects.toThrow(/No se eliminó nada.*products \(1\).*stock_items \(1\).*stock_balances \(1\).*expenses \(1\).*nfc_devices \(1\)/);
    }
    expect(await rows(o.db, tables)).toEqual(before);
    expect(await schema()).toEqual(constraints);
    expect(await functionNames(o.db, PRIVATE)).toEqual(PRIVATE);
  });

  test("entre una migración y otra, el historial anterior sigue funcionando y cada negocio ve lo suyo", async () => {
    await isolated(o);
    await historyStillWorks(o);
  });

  test("confirmada, elimina solo lo retirado: compras, líneas, movimientos y saldos quedan idénticos", async () => {
    const kept = tables.filter((t) => !DROPPED.includes(t));
    const before = await rows(o.db, kept);
    await confirm(o.db, CONFIRM);
    await o.db.applyMigration(TABLES);
    expect(await tableNames(o.db)).toEqual(kept);
    expect(await rows(o.db, kept)).toEqual(before);
    expect(await mentions(o.db, [...DROPPED, ...RPCS, ...PRIVATE])).toEqual([]);
  });
});

test("después de eliminar las tablas, historial, reversos, canjes y sellos funcionan, y los negocios siguen aislados", async () => {
  const o = await oldDatabase();
  try {
    await o.db.applyMigration(FUNCTIONS);
    await confirm(o.db, CONFIRM);
    await o.db.applyMigration(TABLES);
    await isolated(o);
    await historyStillWorks(o);
    // El historial sigue siendo inalterable sin las llaves foráneas.
    await expect(o.db.admin("update public.purchase_items set product_id = $1", [randomUUID()])).rejects.toThrow(/append-only/);
    await expect(o.db.admin("delete from public.ledger_events")).rejects.toThrow(/append-only/);
  } finally {
    await o.db.close();
  }
}, 60_000);

test("una sola fila en cualquiera de las tablas basta para detenerla", async () => {
  const db = await TestDb.create({ stopBefore: TABLES });
  try {
    const [{ id }] = await db.admin<{ id: string }>("insert into public.businesses (slug, name) values ('uno', 'Uno') returning id");
    await db.admin("insert into public.product_categories (business_id, name, name_key) values ($1, 'Sola', private.catalog_key('Sola'))", [id]);
    await expect(db.applyMigration(TABLES)).rejects.toThrow(/product_categories \(1\)/);
    await db.admin("delete from public.product_categories");
    await db.applyMigration(TABLES);
    expect((await tableNames(db)).filter((t) => DROPPED.includes(t))).toEqual([]);
  } finally {
    await db.close();
  }
});
