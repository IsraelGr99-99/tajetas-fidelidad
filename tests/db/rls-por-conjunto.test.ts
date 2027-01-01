import { readdirSync } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { type Aal, type Json, TestDb, sha256 } from "./harness";

/**
 * ADR-039. Dos negocios completos (filas en TODAS las tablas) y cada tipo de persona.
 * Se fotografía qué fila ve cada quien antes de la migración, después de ella y con las
 * migraciones posteriores; además se revisa que ninguna política vuelva a calcularse por fila.
 */
const MIGRATION = "20270101100000_rls_por_conjunto.sql";
const MIGRATIONS_DIR = path.resolve(import.meta.dirname, "../../supabase/migrations");
/** Existían al aplicar ADR-039 y ADR-042 las eliminó. */
const RETIRED = [
  "expenses", "nfc_devices", "pos_sale_lines", "pos_sales", "product_categories", "product_recipes", "products", "sales_imports", "sales_lines",
  "stock_balances", "stock_items", "stock_movements", "stock_movements_with_unit", "stock_unit_changes",
];
const PROGRAM = ["branches", "businesses", "campaign_versions", "campaigns"];
const EVERYTHING = [
  ...PROGRAM, "audit_log", "customers", "ledger_events", "loyalty_cards", "purchase_items", "purchases", "staff_branch_access", "staff_invitations",
  "staff_members", "storage.objects",
].sort();
const BEFORE = [...EVERYTHING, ...RETIRED].sort();
/** RLS habilitada, sin políticas ni permisos: nadie las lee por la API. */
const CLOSED = ["scan_tokens", "wallet_passes"];

type Business = { id: string; slug: string; branch: string; closedBranch: string };
type Person = { userId: string | null; aal?: Aal };
type Row = { key: string; business: string };
/** persona → tabla → filas visibles; `denied` si la base niega el permiso de lectura. */
type Snapshot = Record<string, Record<string, string[] | "denied">>;

let db: TestDb;
let A: Business;
let B: Business;
const people: Record<string, Person> = {};
/** Fila → negocio dueño, leído como superusuario. */
const owners: Record<string, Map<string, string>> = {};
/** Tabla → columnas legibles, al aplicar ADR-039 y con todas las migraciones. */
let columns: Record<string, string>;
let finalColumns: Record<string, string>;
let before: Snapshot;
let after: Snapshot;
let final: Snapshot;
let perRowBefore: string[];

async function seedBusiness(slug: string): Promise<Business> {
  const [b] = await db.admin<{ id: string }>("insert into public.businesses (slug, name, customer_enrollment_open) values ($1, $1, true) returning id", [slug]);
  const branch = async (name: string, active: boolean) => (await db.admin<{ id: string }>(
    "insert into public.branches (business_id, slug, name, active) values ($1, $2, $2, $3) returning id", [b.id, name, active]))[0].id;
  return { id: b.id, slug, branch: await branch("abierta", true), closedBranch: await branch("cerrada", false) };
}

async function staff(b: Business, role: string, opts: { branches?: string[]; active?: boolean; factor?: boolean; userId?: string } = {}) {
  const userId = opts.userId ?? await db.createUser({ email: `${randomUUID()}@personal.test` });
  const [{ id }] = await db.admin<{ id: string }>(
    "insert into public.staff_members (business_id, user_id, role, display_name, active) values ($1, $2, $3, 'Persona', $4) returning id", [b.id, userId, role, opts.active ?? true]);
  for (const branch of opts.branches ?? []) {
    await db.admin("insert into public.staff_branch_access (staff_member_id, branch_id, business_id) values ($1, $2, $3)", [id, branch, b.id]);
  }
  if (opts.factor) await db.enrollMfa(userId);
  return { userId, staffId: id };
}

async function customer(b: Business, opts: { status?: "active" | "disabled"; userId?: string } = {}) {
  const userId = opts.userId ?? await db.createUser({ email: `${randomUUID()}@cliente.test` });
  const [c] = await db.admin<{ id: string }>(
    `insert into public.customers (business_id, auth_user_id, contact_channel, contact_email, display_name, verified_at, privacy_version, privacy_accepted_at)
     values ($1, $2, 'email', $3, 'Cliente', now(), '2026-12-22', now()) returning id`, [b.id, userId, `${randomUUID()}@cliente.test`]);
  const [card] = await db.admin<{ id: string }>("insert into public.loyalty_cards (business_id, customer_id) values ($1, $2) returning id", [b.id, c.id]);
  if (opts.status === "disabled") await db.admin("update public.customers set status = 'disabled', disabled_at = now(), closure_category = 'otro', closure_reason = 'Prueba' where id = $1", [c.id]);
  return { userId, customerId: c.id, cardId: card.id };
}

/** Al menos una fila en cada tabla del negocio, en sucursal abierta, cerrada y sin sucursal. */
async function fill(b: Business, staffId: string, c: { customerId: string; cardId: string }) {
  const one = async (sql: string, params: unknown[]) => (await db.admin<{ id: string }>(`${sql} returning id`, params))[0].id;
  const campaign = await one("insert into public.campaigns (business_id, name) values ($1, 'Programa')", [b.id]);
  const version = await one(
    `insert into public.campaign_versions (campaign_id, business_id, version, name, reward_description, stamps_required, reward_cap_kind)
     values ($1, $2, 1, 'Programa', 'Cortesía', 5, 'min_eligible_item_in_completing_ticket')`, [campaign, b.id]);
  const product = await one("insert into public.products (business_id, name, category, price_cents) values ($1, 'Visita', 'General', 5000)", [b.id]);
  await db.admin("insert into public.products (business_id, name, category, price_cents, active) values ($1, 'Retirado', 'General', 5000, false)", [b.id]);
  for (const branch of [b.branch, b.closedBranch]) {
    const hash = sha256(randomUUID());
    const purchase = await one(
      `insert into public.purchases (business_id, branch_id, card_id, reference_hash, total_cents, eligible_units, recorded_by_staff_id)
       values ($1, $2, $3, $4, 5000, 1, $5)`, [b.id, branch, c.cardId, hash, staffId]);
    await db.admin(
      `insert into public.purchase_items (purchase_id, product_id, product_name, unit_price_cents, quantity, complimentary, counts_for_stamp)
       values ($1, $2, 'Visita', 5000, 1, false, true)`, [purchase, product]);
    await db.admin(
      `insert into public.ledger_events (business_id, branch_id, card_id, customer_id, campaign_version_id, event_type, stamps_delta, purchase_id,
         purchase_reference_hash, idempotency_key, source, actor_staff_id)
       values ($1, $2, $3, $4, $5, 'earn', 1, $6, $7, $8, 'staff_qr', $9)`,
      [b.id, branch, c.cardId, c.customerId, version, purchase, hash, `earn:${randomUUID()}`, staffId]);
  }
  await db.admin(
    `insert into public.ledger_events (business_id, card_id, customer_id, event_type, stamps_delta, reason, idempotency_key, source, actor_staff_id)
     values ($1, $2, $3, 'manual_adjustment', 1, 'Ajuste de prueba', $4, 'admin_console', $5)`, [b.id, c.cardId, c.customerId, `ajuste:${randomUUID()}`, staffId]);
  const item = await one("insert into public.stock_items (business_id, name, unit) values ($1, 'Insumo', 'g')", [b.id]);
  const sale = await one(
    `insert into public.pos_sales (business_id, branch_id, staff_member_id, idempotency_key, payment_method, total_cents)
     values ($1, $2, $3, gen_random_uuid(), 'cash', 100)`, [b.id, b.branch, staffId]);
  const imported = await one(
    `insert into public.sales_imports (business_id, branch_id, file_name, row_count, total_cents, period_start, period_end)
     values ($1, $2, 'x.csv', 1, 1, current_date, current_date)`, [b.id, b.branch]);
  const more: [string, unknown[]][] = [
    ["product_recipes values ($1, $2, $3, 1)", [b.id, product, item]],
    ["stock_balances (business_id, branch_id, item_id, quantity, minimum) values ($1, $2, $3, 1, 0)", [b.id, b.branch, item]],
    ["pos_sale_lines values ($1, $2, $3, 'V', 1, 100, 100)", [sale, b.id, product]],
    ["stock_movements (business_id, branch_id, item_id, sale_id, quantity_delta, reason, actor_staff_id) values ($1, $2, $3, $4, -1, 'venta', $5)", [b.id, b.branch, item, sale, staffId]],
    ["stock_unit_changes (business_id, item_id, old_unit, new_unit, mode, factor, actor_staff_id) values ($1, $2, 'g', 'kg', 'relabel', 1, $3)", [b.id, item, staffId]],
    ["expenses (business_id, spent_on, category, amount_cents) values ($1, current_date, 'Renta', 100)", [b.id]],
    ["sales_lines (import_id, business_id, branch_id, sold_on, product_name, quantity, total_cents) values ($1, $2, $3, current_date, 'x', 1, 1)", [imported, b.id, b.branch]],
    ["nfc_devices (business_id, branch_id, public_id, label) values ($1, $2, $3, 'Sello')", [b.id, b.branch, sha256(b.id).slice(0, 30)]],
    ["product_categories (business_id, name, name_key) values ($1, 'Otra', private.catalog_key('Otra'))", [b.id]],
    ["staff_invitations (business_id, email, display_name, role) values ($1, 'invitada@correo.test', 'Invitada', 'barista')", [b.id]],
    ["wallet_passes (card_id, platform, business_id, object_id) values ($1, 'google', $2, $3)", [c.cardId, b.id, `o-${c.cardId}`]],
    ["scan_tokens (business_id, card_id, purpose, token_hash, expires_at) values ($1, $2, 'identify', $3, now() + interval '5 minutes')", [b.id, c.cardId, sha256(randomUUID())]],
    ["audit_log (business_id, action, outcome) values ($1, 'prueba', 'success')", [b.id]],
  ];
  for (const [sql, params] of more) await db.admin(`insert into public.${sql}`, params);
  for (const [bucket, name] of [["business-logos", `${b.id}/logo.png`], ["product-photos", `${b.id}/${product}/foto.webp`]]) {
    await db.admin("insert into storage.objects (bucket_id, name) values ($1, $2)", [bucket, name]);
  }
}

const from = (table: string) => (table.includes(".") ? table : `public.${table}`);
const select = (table: string) => `select row(${columns[table]})::text as key from ${from(table)}`;

/** Cada fila con su negocio, para saber de quién es lo que ve cada persona. */
async function loadOwners() {
  for (const table of Object.keys(columns)) {
    const business = table === "businesses" ? "t.id" : table === "purchase_items" ? "(select p.business_id from public.purchases p where p.id = t.purchase_id)"
      : table === "storage.objects" ? "split_part(t.name, '/', 1)" : "t.business_id";
    const cols = columns[table].split(", ").map((c) => `t.${c}`).join(", ");
    const rows = await db.admin<Row>(`select row(${cols})::text as key, (${business})::text as business from ${from(table)} t`);
    owners[table] = new Map(rows.map((r) => [r.key, r.business]));
  }
}

/** Las de cumpleaños dejaron de leerse en ADR-045: se excluyen para comparar las mismas filas antes y después (`reparaciones-qa.test.ts` prueba que están cerradas). */
const readableColumns = async () => Object.fromEntries((await db.admin<{ name: string; cols: string }>(`
  select case when c.relnamespace = 'public'::regnamespace then c.relname else 'storage.' || c.relname end as name, string_agg(quote_ident(a.attname), ', ' order by a.attnum) as cols
  from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
  where ((c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v', 'm', 'p')) or c.oid = 'storage.objects'::regclass)
    and has_column_privilege('authenticated', c.oid, a.attnum, 'select') and a.attname !~ '^birth'
  group by 1 order by 1`)).map((r) => [r.name, r.cols]));

async function snapshot(tables = Object.keys(columns)): Promise<Snapshot> {
  const result: Snapshot = {};
  for (const [name, { userId, aal }] of Object.entries(people)) {
    result[name] = {};
    for (const table of tables) {
      result[name][table] = await db.as<{ key: string }>(userId, select(table), [], aal).then((rows) => rows.map((r) => r.key).sort(), (e: Error) => {
        if (/permission denied/.test(e.message)) return "denied" as const;
        throw e;
      });
    }
  }
  return result;
}

/** Tablas donde esa persona ve al menos una fila del negocio. */
function tablesOf(shot: Snapshot, person: string, business: Business): string[] {
  return Object.entries(shot[person]).filter(([table, rows]) => rows !== "denied" && rows.some((key) => owners[table].get(key) === business.id)).map(([table]) => table).sort();
}

type Plan = { [key: string]: unknown; Plans?: Plan[] };
/**
 * Tablas cuyo plan llama a una función de permisos fuera de un InitPlan, es decir, por fila.
 * Se revisa el plan y no el texto de `pg_policies` porque es lo que PostgreSQL ejecuta.
 */
async function perRowTables(tables: Record<string, string>): Promise<string[]> {
  const person = people["dueña A"];
  const bad: string[] = [];
  for (const table of Object.keys(tables)) {
    const [{ "QUERY PLAN": plan }] = await db.as<{ "QUERY PLAN": { Plan: Plan }[] }>(
      person.userId, `explain (verbose, format json) select ${tables[table]} from ${from(table)}`, [], person.aal);
    const visit = ({ Plans = [], ...node }: Plan): boolean =>
      /\b(private|auth)\.\w+\(/.test(JSON.stringify(node)) || Plans.some((p) => p["Parent Relationship"] !== "InitPlan" && visit(p));
    if (visit(plan[0].Plan)) bad.push(table);
  }
  return bad.sort();
}

beforeAll(async () => {
  db = await TestDb.create({ storage: true, stopBefore: MIGRATION });
  A = await seedBusiness("negocio-a");
  B = await seedBusiness("negocio-b");
  const ownerA = await staff(A, "owner", { factor: true });
  const ownerB = await staff(B, "owner", { factor: true });
  const customerA = await customer(A);
  await customer(A);
  const customerB = await customer(B);
  await fill(A, ownerA.staffId, customerA);
  await fill(B, ownerB.staffId, customerB);

  const adminA = await staff(A, "admin", { factor: true });
  const noFactor = await staff(A, "owner");
  const dual = await staff(A, "owner", { factor: true });
  await staff(B, "barista", { userId: dual.userId, branches: [B.branch] });
  const staffAndCustomer = await staff(A, "barista", { branches: [A.branch] });
  await customer(B, { userId: staffAndCustomer.userId });
  const bothCards = await customer(A);
  await customer(B, { userId: bothCards.userId });
  const platform = await db.createUser({ email: "plataforma@iautomexa.test" });
  await db.admin("insert into private.platform_admins (user_id) values ($1)", [platform]);
  await db.enrollMfa(platform);

  Object.assign(people, {
    "anónimo": { userId: null },
    "cuenta sin relación": { userId: await db.createUser({ email: "nadie@correo.test" }) },
    "cliente A": { userId: customerA.userId },
    "cliente A desactivado": { userId: (await customer(A, { status: "disabled" })).userId },
    "cliente de A y B": { userId: bothCards.userId },
    "barista A": { userId: (await staff(A, "barista", { branches: [A.branch] })).userId },
    "gerente A": { userId: (await staff(A, "manager", { branches: [A.branch, A.closedBranch] })).userId },
    "gerente A sin sucursal": { userId: (await staff(A, "manager")).userId },
    "admin A": { userId: adminA.userId, aal: "aal2" },
    "admin A en aal1": { userId: adminA.userId, aal: "aal1" },
    "dueña A": { userId: ownerA.userId, aal: "aal2" },
    "dueña A en aal1": { userId: ownerA.userId, aal: "aal1" },
    "dueña A sin factor y JWT aal2": { userId: noFactor.userId, aal: "aal2" },
    "dueña A inactiva": { userId: (await staff(A, "owner", { factor: true, active: false })).userId, aal: "aal2" },
    "gerente A inactivo": { userId: (await staff(A, "manager", { branches: [A.branch], active: false })).userId },
    "dueña B": { userId: ownerB.userId, aal: "aal2" },
    "dueña A y barista B": { userId: dual.userId, aal: "aal2" },
    "barista A y cliente B": { userId: staffAndCustomer.userId },
    "administrador de plataforma": { userId: platform, aal: "aal2" },
  } satisfies Record<string, Person>);

  columns = await readableColumns();
  await loadOwners();

  before = await snapshot();
  perRowBefore = await perRowTables(columns);
  await db.applyMigration(MIGRATION);
  after = await snapshot();
  // La última migración borra tablas con filas: exige confirmarlo en la sesión (ADR-042).
  await db.admin("select set_config('loyalty.eliminar_datos_de_venta', 'si, tengo respaldo', false)");
  for (const file of readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql") && f > MIGRATION).sort()) await db.applyMigration(file);
  finalColumns = await readableColumns();
  final = await snapshot(Object.keys(finalColumns));
}, 60_000);
afterAll(async () => { await db?.close(); });

test("la prueba cubre todas las tablas legibles y cada una tiene filas de ambos negocios", async () => {
  expect(Object.keys(columns).sort()).toEqual(BEFORE);
  expect(Object.keys(finalColumns).sort()).toEqual(EVERYTHING);
  for (const table of BEFORE) {
    const seen = new Set(owners[table].values());
    expect({ table, a: seen.has(A.id), b: seen.has(B.id) }).toEqual({ table, a: true, b: true });
  }
  const rls = await db.admin<{ name: string }>("select relname as name from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r', 'p') and not relrowsecurity");
  expect(rls).toEqual([]);
});

describe("equivalencia con las políticas anteriores", () => {
  test("cada persona ve exactamente las mismas filas, salvo en businesses y branches", () => {
    const rest = (shot: Snapshot) => Object.fromEntries(Object.entries(shot).map(([person, tables]) =>
      [person, Object.fromEntries(Object.entries(tables).filter(([table]) => table !== "businesses" && table !== "branches"))]));
    expect(rest(after)).toEqual(rest(before));
  });

  test("en businesses y branches solo se quitaron filas, y solo de negocios ajenos", () => {
    for (const person of Object.keys(people)) {
      for (const table of ["businesses", "branches"]) {
        const [old, now] = [before[person][table] as string[], after[person][table]];
        if (now === "denied") { expect(person).toBe("anónimo"); continue; }
        expect(old).toEqual(expect.arrayContaining(now));
        const mine = new Set(now.map((key) => owners[table].get(key)));
        // De un negocio propio se conserva todo lo que ya se veía.
        expect({ person, table, lost: old.filter((key) => !now.includes(key) && mine.has(owners[table].get(key))) }).toEqual({ person, table, lost: [] });
      }
    }
  });
});

describe("matriz de aislamiento con el esquema vigente", () => {
  const CUSTOMER = [...PROGRAM, "customers", "loyalty_cards"].sort();
  const BARISTA = [...PROGRAM, "staff_branch_access", "staff_members"].sort();
  const MANAGER = [...BARISTA, "ledger_events", "purchase_items", "purchases"].sort();
  const cases: [string, string[], string[]][] = [
    ["anónimo", [], []],
    ["cuenta sin relación", [], []],
    ["cliente A", CUSTOMER, []],
    // Conserva su registro y el programa para poder reactivarse; no su tarjeta.
    ["cliente A desactivado", [...PROGRAM, "customers"].sort(), []],
    ["cliente de A y B", CUSTOMER, CUSTOMER],
    ["barista A", BARISTA, []],
    ["gerente A", MANAGER, []],
    ["gerente A sin sucursal", [...PROGRAM, "staff_members"].sort(), []],
    ["admin A", EVERYTHING, []],
    // Sin segundo paso solo ve su propia fila de personal.
    ["admin A en aal1", ["staff_members"], []],
    ["dueña A", EVERYTHING, []],
    ["dueña A en aal1", ["staff_members"], []],
    ["dueña A sin factor y JWT aal2", ["staff_members"], []],
    ["dueña A inactiva", ["staff_members"], []],
    ["gerente A inactivo", ["staff_branch_access", "staff_members"], []],
    ["dueña B", [], EVERYTHING],
    ["dueña A y barista B", EVERYTHING, BARISTA],
    ["barista A y cliente B", BARISTA, CUSTOMER],
    ["administrador de plataforma", [], []],
  ];

  test.each(cases)("%s", (person, inA, inB) => {
    expect({ A: tablesOf(final, person, A), B: tablesOf(final, person, B) }).toEqual({ A: inA, B: inB });
  });

  test("la matriz incluye a todas las personas", () => {
    expect(cases.map(([person]) => person).sort()).toEqual(Object.keys(people).sort());
  });

  test("filas exactas: cliente solo lo suyo; dueña todo su negocio; gerente solo su sucursal abierta", () => {
    const count = (person: string, table: string) => final[person][table].length;
    const total = (table: string, b: Business) => [...owners[table].values()].filter((id) => id === b.id).length;
    expect([count("cliente A", "customers"), count("cliente A", "loyalty_cards"), count("cliente A", "businesses"), count("cliente A", "branches")]).toEqual([1, 1, 1, 1]);
    expect(total("customers", A)).toBeGreaterThan(1);
    // Regla anterior que se conserva: ni la dueña lee por la API las compras de una sucursal cerrada.
    // Y desde ADR-042 nadie lista las fotos de producto: de Storage queda solo el logotipo.
    const oneLess = ["purchases", "purchase_items", "storage.objects"];
    for (const table of EVERYTHING) {
      expect({ table, n: count("dueña A", table) }).toEqual({ table, n: total(table, A) - (oneLess.includes(table) ? 1 : 0) });
    }
    // Tres movimientos en A: sucursal abierta, sucursal cerrada y ajuste sin sucursal.
    expect([total("ledger_events", A), count("gerente A", "ledger_events"), count("gerente A", "purchases"), count("gerente A", "purchase_items")]).toEqual([3, 1, 1, 1]);
    expect([count("barista A", "branches"), count("dueña A", "branches")]).toEqual([1, 2]);
  });

  test.each(CLOSED)("nadie lee %s", async (table) => {
    for (const { userId, aal } of Object.values(people)) await expect(db.as(userId, `select 1 from public.${table}`, [], aal)).rejects.toThrow(/permission denied/);
  });
});

describe("nadie puede listar negocios", () => {
  const publicBusiness = (userId: string | null, slug: string | null) => db.rpc(userId, "get_public_business", [slug]);

  test("antes de la migración un anónimo los listaba todos; ahora la tabla le está cerrada", async () => {
    expect(new Set((before["anónimo"].businesses as string[]).map((key) => owners.businesses.get(key)))).toEqual(new Set(owners.businesses.values()));
    expect([final["anónimo"].businesses, final["anónimo"].branches]).toEqual(["denied", "denied"]);
    for (const sql of ["select count(*) from public.businesses", "select slug from public.businesses where slug = 'negocio-a'"]) {
      await expect(db.as(null, sql)).rejects.toThrow(/permission denied/);
    }
  });

  test("anon no lee ninguna tabla ni vista de public, ni una columna", async () => {
    expect(await db.admin(`select c.relname from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v', 'm', 'p')
      and has_any_column_privilege('anon', c.oid, 'select')`)).toEqual([]);
  });

  test("con el enlace exacto se obtiene un negocio y solo lo que muestra su página", async () => {
    for (const userId of [null, people["cuenta sin relación"].userId, people["cliente A"].userId, people["dueña A"].userId]) {
      const r = await publicBusiness(userId, "negocio-b");
      expect(r).toMatchObject({ ok: true, business: { name: "negocio-b", customer_enrollment_open: true } });
      expect(Object.keys(r.business as Json).sort()).toEqual([
        "brand_cta", "brand_description", "brand_headline", "brand_terms", "card_background_color", "card_cover_path", "card_logo_path", "card_secondary_color",
        "card_stamp_icon", "card_text_color", "card_wide_logo_path", "customer_enrollment_open", "name", "privacy_address", "privacy_email", "privacy_responsible", "program", "rule",
      ]);
      expect(JSON.stringify(r)).not.toContain(B.id);
    }
    await db.admin("update public.businesses set customer_enrollment_open = false where id = $1", [B.id]);
    expect(await publicBusiness(null, "negocio-b")).toMatchObject({ ok: true, business: { customer_enrollment_open: false } });
  });

  test.each([["comodín", "%"], ["prefijo", "negocio-"], ["guion bajo", "negocio-_"], ["mayúsculas", "NEGOCIO-A"], ["vacío", ""], ["nulo", null], ["inexistente", "no-existe"]])(
    "%s no devuelve nada", async (_, slug) => {
      expect(await publicBusiness(null, slug)).toEqual({ ok: false, code: "not_found" });
    });
});

describe("las políticas se calculan una vez por consulta", () => {
  test("ninguna tabla llama funciones de permisos por fila", async () => {
    expect(await perRowTables(finalColumns)).toEqual([]);
  });

  test("la revisión sí detecta las políticas anteriores", () => {
    expect(perRowBefore).toEqual(BEFORE.filter((table) => table !== "businesses"));
  });

  test("ninguna política de lectura es para todos, incluye a anon o deja pasar cualquier fila", async () => {
    const policies = await db.admin<{ tabla: string; roles: string; qual: string | null }>(`
      select schemaname || '.' || tablename as tabla, roles::text, qual from pg_policies
      where schemaname in ('public', 'private') and permissive = 'PERMISSIVE' and cmd in ('SELECT', 'ALL')`);
    // Cada tabla legible tiene la suya: la revisión no pasa por falta de políticas.
    expect([...new Set(policies.map((p) => p.tabla))].sort()).toEqual(EVERYTHING.filter((t) => t !== "storage.objects").map((t) => `public.${t}`));
    for (const p of policies) {
      expect(p).toMatchObject({ roles: "{authenticated}", qual: expect.stringMatching(/uid\(\)|_ids\(/) });
    }
  });

  test("los conjuntos solo se ejecutan con sesión y no aceptan a otra persona como argumento", async () => {
    const rows = await db.admin<{ name: string; args: string; config: string; anon: boolean; signed: boolean }>(`
      select p.proname as name, pg_get_function_identity_arguments(p.oid) as args, p.proconfig::text as config,
        has_function_privilege('anon', p.oid, 'execute') as anon, has_function_privilege('authenticated', p.oid, 'execute') as signed
      from pg_proc p where p.pronamespace = 'private'::regnamespace and p.prosecdef and p.proname ~ '_ids$' order by 1`);
    expect(rows.map((r) => r.name)).toEqual(["active_customer_ids", "customer_business_ids", "operable_branch_ids", "staff_business_ids"]);
    for (const r of rows) {
      expect(r).toMatchObject({ config: '{"search_path=\\"\\""}', anon: false, signed: true });
      expect(r.args).not.toMatch(/uuid/);
    }
  });
});
