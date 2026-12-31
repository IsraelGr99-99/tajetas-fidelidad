import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { IDS, TestDb } from "./harness";

let db: TestDb;

beforeAll(async () => { db = await TestDb.create(); });
afterAll(async () => { await db?.close(); });

describe("negocio de ejemplo", () => {
  const summary = async () => (await db.admin(`select
    (select count(*)::int from public.businesses) as businesses,
    (select count(*)::int from public.branches) as branches,
    (select count(*)::int from public.customers) as customers,
    (select count(*)::int from public.campaign_versions) as versions,
    (select reward_cap_kind::text from public.campaign_versions where business_id = $1) as cap`, [IDS.business]))[0];

  test("trae una sucursal y un programa sin tope en dinero, y ningún cliente", async () => {
    expect(await summary()).toEqual({ businesses: 1, branches: 1, customers: 0, versions: 1, cap: null });
  });

  test("repetir el seed no duplica ni sobrescribe lo que ya cambió el negocio", async () => {
    await db.admin("update public.businesses set name = 'Nombre propio' where id = $1", [IDS.business]);
    const before = await summary();
    await db.pg.exec(readFileSync(path.resolve(import.meta.dirname, "../../supabase/seed.sql"), "utf8"));
    expect(await summary()).toEqual(before);
    expect(await db.admin("select name from public.businesses")).toEqual([{ name: "Nombre propio" }]);
  });
});
