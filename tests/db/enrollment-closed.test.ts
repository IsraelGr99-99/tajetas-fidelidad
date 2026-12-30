import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { IDS, TestDb } from "./harness";

/**
 * H-07: el alta de clientes la decide la base por negocio
 * (`businesses.customer_enrollment_open`), no la app. Las RPC se llaman directo,
 * como lo haría cualquiera con la llave publicable.
 */
const MIGRATION = "20261218110000_alta_clientes_por_negocio.sql";
let db: TestDb;
let closedId: string;

beforeAll(async () => {
  db = await TestDb.create();
  [{ id: closedId }] = await db.admin<{ id: string }>(
    "insert into public.businesses (slug, name, is_demo) values ('negocio-cerrado', 'Negocio Cerrado', true) returning id",
  );
});
afterAll(async () => {
  await db?.close();
});

async function newUser() {
  return db.createUser({ email: `cliente-${crypto.randomUUID().slice(0, 8)}@correo.test` });
}

describe("alta de clientes por negocio", () => {
  test("un negocio nuevo nace con el alta cerrada y el del seed la tiene abierta", async () => {
    const rows = await db.admin<{ slug: string; customer_enrollment_open: boolean }>(
      "select slug, customer_enrollment_open from public.businesses where id in ($1, $2) order by slug",
      [IDS.business, closedId],
    );
    expect(rows).toEqual([
      { slug: "negocio-cerrado", customer_enrollment_open: false },
      { slug: "negocio-ejemplo", customer_enrollment_open: true },
    ]);
  });

  test("enroll_customer y enroll_customer_with_birthday rechazan un negocio cerrado sin crear nada", async () => {
    const userId = await newUser();
    expect(await db.rpc(userId, "enroll_customer", ["negocio-cerrado", "Ana", "2026-10-23"]))
      .toEqual({ ok: false, code: "enrollment_closed" });
    expect(await db.rpc(userId, "enroll_customer_with_birthday", ["negocio-cerrado", "Ana", "2026-10-23", 3, 14, true, "2026-10-26"]))
      .toEqual({ ok: false, code: "enrollment_closed" });
    const customers = await db.admin("select id from public.customers where business_id = $1", [closedId]);
    expect(customers).toEqual([]);
  });

  test("con el alta abierta, la misma llamada crea la tarjeta", async () => {
    const userId = await newUser();
    expect(await db.rpc(userId, "enroll_customer_with_birthday", ["negocio-ejemplo", "Ana", "2026-10-23", null, null, false, "2026-10-26"]))
      .toMatchObject({ ok: true, already_enrolled: false });
  });

  test("reactivar una tarjeta desactivada también exige el alta abierta", async () => {
    await db.service("update public.businesses set customer_enrollment_open = true where id = $1", [closedId]);
    const userId = await newUser();
    expect((await db.rpc(userId, "enroll_customer", ["negocio-cerrado", null, "2026-10-23"])).ok).toBe(true);
    expect(await db.rpc(userId, "disable_my_customer_account", ["negocio-cerrado", "otro", "Ya no vengo"])).toMatchObject({ ok: true });
    await db.service("update public.businesses set customer_enrollment_open = false where id = $1", [closedId]);

    expect(await db.rpc(userId, "reactivate_my_customer_account", ["negocio-cerrado", "2026-10-23"]))
      .toEqual({ ok: false, code: "enrollment_closed" });
    const [row] = await db.admin<{ status: string }>("select status from public.customers where auth_user_id = $1", [userId]);
    expect(row.status).toBe("disabled");
    // Tampoco se puede rodear el cierre pidiendo un alta nueva.
    expect(await db.rpc(userId, "enroll_customer", ["negocio-cerrado", null, "2026-10-23"])).toEqual({ ok: false, code: "enrollment_closed" });
  });

  test("ni anon ni el personal (aun owner con segundo factor) pueden abrir el alta", async () => {
    const owner = await db.createStaff("owner", { businessId: closedId, branchAccess: false });
    await db.admin("insert into auth.mfa_factors (user_id, status) values ($1, 'verified')", [owner.userId]);
    const sql = "update public.businesses set customer_enrollment_open = true where id = $1";
    await expect(db.as(owner.userId, sql, [closedId], "aal2")).rejects.toThrow(/permission denied/);
    await expect(db.as(null, sql, [closedId])).rejects.toThrow(/permission denied/);
    const [{ open }] = await db.admin<{ open: boolean }>("select customer_enrollment_open as open from public.businesses where id = $1", [closedId]);
    expect(open).toBe(false);
  });

  test("los negocios DEMO creados por un propietario nacen cerrados", async () => {
    const owner = await db.createStaff("owner");
    await db.admin("insert into auth.mfa_factors (user_id, status) values ($1, 'verified')", [owner.userId]);
    const created = await db.rpc(owner.userId, "create_demo_business", ["demo-cerrado", "Demo Cerrado", "Principal"], "aal2");
    expect(created.ok).toBe(true);
    expect(await db.rpc(await newUser(), "enroll_customer", ["demo-cerrado", null, "2026-10-23"])).toEqual({ ok: false, code: "enrollment_closed" });
  });
});

describe("la migración sobre datos existentes", () => {
  test("no abre el alta de ningún negocio y no cambia ninguna otra columna ni fila", async () => {
    const old = await TestDb.create({ stopBefore: MIGRATION });
    try {
      await old.admin(
        `insert into public.businesses (id, slug, name, is_demo) values
           ($1, 'negocio-ejemplo', 'Negocio de ejemplo', true),
           ('00000000-0000-4000-8000-0000000000f2', 'otro-negocio', 'Otro', true)`,
        [IDS.business],
      );
      const snapshot = "select to_jsonb(b) as row from public.businesses b order by slug";
      const before = await old.admin<{ row: Record<string, unknown> }>(snapshot);
      await old.applyMigration(MIGRATION);
      const after = await old.admin<{ row: Record<string, unknown> }>(snapshot);

      expect(after.map((r) => [r.row.slug, r.row.customer_enrollment_open])).toEqual([
        ["negocio-ejemplo", false],
        ["otro-negocio", false],
      ]);
      const strip = (row: Record<string, unknown>) => {
        const copy = { ...row };
        delete copy.customer_enrollment_open;
        return copy;
      };
      expect(after.map((r) => strip(r.row))).toEqual(before.map((r) => r.row));
    } finally {
      await old.close();
    }
  });
});
