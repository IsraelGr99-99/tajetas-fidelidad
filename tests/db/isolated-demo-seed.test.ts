import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { TestDb } from "./harness";

const seed = readFileSync(path.resolve(import.meta.dirname, "../../supabase/demo/seed.sql"), "utf8");
const attachStaff = readFileSync(path.resolve(import.meta.dirname, "../../supabase/demo/attach-staff.sql"), "utf8");
let db: TestDb;

beforeAll(async () => {
  db = await TestDb.create({ seed: false });
  await db.pg.exec(seed);
});
afterAll(async () => { await db?.close(); });

describe("seed aislado para demostración", () => {
  test("rechaza una base que ya contiene otro negocio", async () => {
    const populated = await TestDb.create();
    try {
      await expect(populated.pg.exec(seed)).rejects.toThrow(/contiene otras empresas/);
      await populated.pg.exec("rollback");
      const rows = await populated.admin("select id from public.businesses where slug in ('norte-barber-studio', 'brisa-helados')");
      expect(rows).toEqual([]);
    } finally {
      await populated.close();
    }
  });

  test("crea dos empresas, cuatro sucursales y sus programas sin clientes, y se puede repetir", async () => {
    const summary = () => db.admin(`select b.slug,
      (select count(*)::int from public.branches br where br.business_id = b.id) as branches,
      (select count(*)::int from public.campaigns c where c.business_id = b.id and c.is_active) as programs,
      (select count(*)::int from public.campaign_versions v where v.business_id = b.id and v.reward_cap_kind is null and v.stamp_conditions is not null) as versions,
      (select count(*)::int from public.customers c where c.business_id = b.id) as customers
      from public.businesses b order by b.slug`);
    const expected = [
      { slug: "brisa-helados", branches: 2, programs: 1, versions: 1, customers: 0 },
      { slug: "norte-barber-studio", branches: 2, programs: 1, versions: 1, customers: 0 },
    ];
    expect(await summary()).toEqual(expected);
    await db.pg.exec(seed);
    expect(await summary()).toEqual(expected);
  });

  test("vincula al propietario y responsables únicamente con cuentas Auth verificadas", async () => {
    const owner = await db.createUser({ email: "owner-demo@staff.test" });
    const norte = await db.createUser({ email: "norte-demo@staff.test" });
    const brisa = await db.createUser({ email: "brisa-demo@staff.test" });
    await db.admin("select set_config('app.demo_owner_user_id', $1, false)", [owner]);
    await db.admin("select set_config('app.demo_norte_manager_user_id', $1, false)", [norte]);
    await db.admin("select set_config('app.demo_brisa_manager_user_id', $1, false)", [brisa]);
    await db.pg.exec(attachStaff);
    await db.pg.exec(attachStaff);
    const rows = await db.admin<{ slug: string; role: string; count: number }>(`select b.slug, sm.role::text as role, count(*)::int as count
      from public.staff_members sm join public.businesses b on b.id = sm.business_id
      where b.slug in ('norte-barber-studio', 'brisa-helados')
      group by b.slug, sm.role order by b.slug, sm.role`);
    expect(rows).toEqual([
      { slug: "brisa-helados", role: "owner", count: 1 },
      { slug: "brisa-helados", role: "manager", count: 1 },
      { slug: "norte-barber-studio", role: "owner", count: 1 },
      { slug: "norte-barber-studio", role: "manager", count: 1 },
    ]);
    const visibleToNorte = await db.as<{ business_id: string }>(norte,
      "select distinct business_id from public.campaigns order by business_id");
    expect(visibleToNorte).toEqual([{ business_id: "10000000-0000-4000-8000-000000000001" }]);
    const visibleToBrisa = await db.as<{ business_id: string }>(brisa,
      "select distinct business_id from public.campaigns order by business_id");
    expect(visibleToBrisa).toEqual([{ business_id: "20000000-0000-4000-8000-000000000001" }]);
  });
});
