import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { IDS, TestDb } from "./harness";

/** supabase/verificacion/despues-de-migrar.sql: lo que Israel corre tras migrar o restaurar. */
const ROOT = path.resolve(import.meta.dirname, "../..");
const SCRIPT = readFileSync(path.join(ROOT, "supabase/verificacion/despues-de-migrar.sql"), "utf8");
const VERSIONS = readdirSync(path.join(ROOT, "supabase/migrations"))
  .filter((f) => f.endsWith(".sql"))
  .map((f) => f.slice(0, 14))
  .sort();

type Row = { n: number; revision: string; estado: "ok" | "aviso" | "MAL"; detalle: string };

let db: TestDb;

async function verify(): Promise<Row[]> {
  await db.pg.exec("reset role");
  const results = await db.pg.exec(SCRIPT);
  return results.at(-1)!.rows as Row[];
}

/** Daña la base, revisa y deshace. Devuelve los renglones que no están ok. */
async function broken(sql: string): Promise<Record<number, string>> {
  await db.pg.exec(`reset role; begin; ${sql}`);
  try {
    const rows = await verify();
    return Object.fromEntries(rows.filter((r) => r.estado === "MAL").map((r) => [r.n, r.detalle]));
  } finally {
    await db.pg.exec("rollback");
  }
}

beforeAll(async () => {
  db = await TestDb.create({ storage: true });
  // Lo que PGlite no trae y Supabase sí: historial de la CLI y pg_cron.
  await db.pg.exec(`
    create schema supabase_migrations;
    create table supabase_migrations.schema_migrations (version text primary key);
    insert into supabase_migrations.schema_migrations select unnest('{${VERSIONS.join(",")}}'::text[]);
    create schema cron;
    create table cron.job (jobname text, active boolean);
    create table cron.job_run_details (status text, start_time timestamptz);
    insert into cron.job values ('fidelidad-limpieza-temporal', true);`);
  const customer = await db.createCustomer();
  const barista = await db.createStaff("barista");
  expect((await db.stamp(barista.userId, customer)).ok).toBe(true);
});
afterAll(async () => {
  await db?.close();
});

describe("base recién migrada", () => {
  test("ningún MAL, y las listas del archivo coinciden con las migraciones del repositorio", async () => {
    const rows = await verify();
    expect(rows).toHaveLength(20);
    expect(rows.filter((r) => r.estado === "MAL")).toEqual([]);
    expect(rows.find((r) => r.n === 1)).toMatchObject({ estado: "ok" });
  });

  test("las listas de funciones son exactas: no sobra ni falta ninguna de public", async () => {
    const listed = [...SCRIPT.matchAll(/v_(?:con_sesion|solo_servidor) constant text\[\] := regexp_split_to_array\(btrim\('([^']+)'/g)]
      .flatMap((m) => m[1].trim().split(/\s+/))
      .sort();
    const real = await db.admin<{ f: string }>("select distinct proname::text as f from pg_proc where pronamespace = 'public'::regnamespace order by 1");
    expect(listed).toEqual(real.map((r) => r.f).sort());
  });

  test("no muestra datos personales", async () => {
    const [{ contacto }] = await db.admin<{ contacto: string }>("select contact_email as contacto from public.customers limit 1");
    expect(JSON.stringify(await verify())).not.toContain(contacto);
  });

  test("es de solo lectura aunque alguien le agregue una escritura", async () => {
    const tampered = SCRIPT.replace("(20, 'Registro de negocios', $q$", "(20, 'Registro de negocios', $q$ with x as (delete from public.scan_tokens returning 1) ");
    expect(tampered).not.toBe(SCRIPT);
    const count = async () => (await db.admin<{ n: number }>("select count(*)::int as n from public.scan_tokens"))[0].n;
    const before = await count();
    expect(before).toBeGreaterThan(0);
    const row = ((await db.pg.exec(tampered)).at(-1)!.rows as Row[]).find((r) => r.n === 20);
    expect(row?.detalle).toMatch(/read-only transaction/);
    expect(await count()).toBe(before);
  });
});

describe("detecta el daño", () => {
  test("restaurar en un proyecto nuevo deja funciones y tablas abiertas", async () => {
    const mal = await broken(`
      alter default privileges in schema public grant all on tables to anon, authenticated;
      alter default privileges in schema public grant execute on functions to anon, authenticated;
      grant all on public.customers to anon;
      grant execute on function public.wallet_stale_passes(integer) to anon, authenticated;`);
    expect(mal[4]).toContain("wallet_stale_passes");
    expect(mal[5]).toContain("wallet_stale_passes");
    expect(mal[7]).toContain("anon customers");
    expect(mal[8]).toContain("tablas");
    expect(Object.keys(mal)).toEqual(["4", "5", "7", "8"]);
  });

  test.each<[string, string, number, RegExp]>([
    ["migración sin registrar", "delete from supabase_migrations.schema_migrations where version = '20270109100000'", 1, /20270109100000/],
    ["historial que no coincide con las tablas", "delete from supabase_migrations.schema_migrations where version = '20270103110000'", 2, /no coincide/],
    ["función borrada", "drop function public.add_stamp(uuid, text, integer, text)", 3, /add_stamp/],
    ["permiso que falta", "revoke execute on function public.add_stamp(uuid, text, integer, text) from authenticated", 6, /authenticated add_stamp/],
    ["RLS apagada", "alter table public.customers disable row level security", 9, /customers/],
    ["función sin search_path", "alter function public.add_stamp(uuid, text, integer, text) reset search_path", 10, /add_stamp/],
    ["historial editable", "alter table public.ledger_events disable trigger ledger_events_append_only", 11, /ledger_events_append_only/],
    ["saldo alterado", "update public.loyalty_cards set stamps_balance = stamps_balance + 1", 12, /1 tarjetas/],
    ["negocio sin suscripción", `delete from private.subscriptions where business_id = '${IDS.business}'`, 13, /1 negocios/],
    ["limpieza sin programar", "delete from cron.job", 14, /fidelidad-limpieza-temporal/],
    ["bucket cambiado", "update storage.buckets set allowed_mime_types = null where id = 'business-logos'", 15, /business-logos/],
    ["Storage abierto", "drop policy imagenes_solo_servidor_insert on storage.objects", 16, /imagenes_solo_servidor/],
    ["sin pg_cron", "drop schema cron cascade", 14, /no se pudo revisar/],
  ])("%s", async (_name, sql, n, expected) => {
    expect((await broken(sql))[n]).toMatch(expected);
  });

  test("la destructiva pendiente es un aviso, no un error", async () => {
    await db.pg.exec(`begin; delete from supabase_migrations.schema_migrations where version = '20270103110000'; create table public.products (id int);`);
    const rows = await verify();
    await db.pg.exec("rollback");
    expect(rows[0]).toMatchObject({ estado: "aviso", detalle: expect.stringContaining("no uses db push") });
    expect(rows[1].estado).toBe("ok");
  });
});
