import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { IDS, TestDb } from "./harness";

/** H-14 (ADR-037): solo el servidor escribe imágenes en Storage. */
const MIGRATION = "20261231100000_storage_solo_servidor.sql";
const INSERT = "insert into storage.objects (bucket_id, name) values ($1, $2)";
const otherBusiness = "00000000-0000-4000-8000-0000000000f2";

let db: TestDb;
let productId: string;
let owner: { userId: string };
let outsider: { userId: string };

beforeAll(async () => {
  db = await TestDb.create({ storage: true });
  productId = await db.productId("Espresso (ejemplo)");
  await db.admin("insert into public.businesses (id, name, slug) values ($1, 'Otro negocio', 'otro-negocio')", [otherBusiness]);
  owner = await db.createStaff("owner");
  outsider = await db.createStaff("owner", { businessId: otherBusiness, branchAccess: false });
});
afterAll(async () => { await db?.close(); });

const logoPath = (ext = "png", business: string = IDS.business) => `${business}/${randomUUID()}.${ext}`;
const photoPath = (ext = "webp") => `${IDS.business}/${productId}/${randomUUID()}.${ext}`;
const names = async (name: string) => (await db.admin("select 1 from storage.objects where name = $1", [name])).length;
const setTheme = (userId: string, path: string | null) =>
  db.rpc(userId, "set_business_card_theme", [IDS.business, "#172b4d", "#f6bb54", "#ffffff", path], "aal2");

describe.each([
  ["business-logos", () => logoPath()],
  ["product-photos", () => photoPath()],
] as const)("escritura directa en %s", (bucket, newPath) => {
  test("owner y admin con aal2 no pueden insertar, actualizar ni borrar", async () => {
    const path = newPath();
    await db.service(INSERT, [bucket, path]);
    for (const { userId } of [owner, await db.createStaff("admin")]) {
      expect(await db.as(userId, "select private.has_role($1, array['owner','admin']::public.staff_role[]) as allowed", [IDS.business], "aal2"))
        .toEqual([{ allowed: true }]);
      await expect(db.as(userId, INSERT, [bucket, newPath()], "aal2")).rejects.toThrow(/row-level security/);
      // Sin política aplicable, RLS deja `update` y `delete` en cero filas.
      expect(await db.as(userId, "update storage.objects set name = $2 where name = $1 returning id", [path, newPath()], "aal2")).toEqual([]);
      expect(await db.as(userId, "delete from storage.objects where name = $1 returning id", [path], "aal2")).toEqual([]);
    }
    expect(await names(path)).toBe(1);
  });

  test("barista, otro negocio, cliente y anónimo tampoco", async () => {
    const barista = await db.createStaff("barista");
    const customer = await db.createUser({ email: "storage.cliente@correo.test" });
    for (const userId of [barista.userId, outsider.userId, customer, null]) {
      await expect(db.as(userId, INSERT, [bucket, newPath()])).rejects.toThrow(/row-level security/);
    }
  });

  test("service_role sube, reemplaza y borra", async () => {
    const path = newPath();
    const renamed = newPath();
    await db.service(INSERT, [bucket, path]);
    expect(await db.service("update storage.objects set name = $2 where name = $1 returning name", [path, renamed])).toEqual([{ name: renamed }]);
    expect(await db.service("delete from storage.objects where name = $1 returning name", [renamed])).toEqual([{ name: renamed }]);
  });

  test("sigue cerrado aunque alguien agregue una política permisiva general", async () => {
    const path = newPath();
    await db.service(INSERT, [bucket, path]);
    await db.admin("create policy demasiado_amplia on storage.objects for all to anon, authenticated using (true) with check (true)");
    try {
      for (const userId of [owner.userId, null]) {
        await expect(db.as(userId, INSERT, [bucket, newPath()])).rejects.toThrow(/row-level security/);
        expect(await db.as(userId, "update storage.objects set name = 'x' where name = $1 returning id", [path])).toEqual([]);
        expect(await db.as(userId, "delete from storage.objects where name = $1 returning id", [path])).toEqual([]);
      }
      // Otros buckets no cambian, pero un objeto suyo no se puede mover a uno protegido.
      const other = `libre/${randomUUID()}`;
      await expect(db.as(owner.userId, INSERT, ["otro-bucket", other])).resolves.toEqual([]);
      await expect(db.as(owner.userId, "update storage.objects set bucket_id = $1 where name = $2", [bucket, other])).rejects.toThrow(/row-level security/);
    } finally {
      await db.admin("drop policy demasiado_amplia on storage.objects");
    }
  });
});

test("los buckets siguen públicos, con límite de 2 MB y solo el formato de salida", async () => {
  expect(await db.admin("select id, public, file_size_limit, allowed_mime_types from storage.buckets order by id")).toEqual([
    { id: "business-logos", public: true, file_size_limit: 2097152, allowed_mime_types: ["image/png"] },
    { id: "product-photos", public: true, file_size_limit: 2097152, allowed_mime_types: ["image/webp"] },
  ]);
});

describe("rutas que aceptan las RPC", () => {
  test("logotipo: solo dentro del negocio y con el formato generado", async () => {
    const valid = logoPath();
    for (const bad of [
      logoPath("jpg"), logoPath("webp"), logoPath("svg"), logoPath("png", otherBusiness), `${valid}\n`, `${valid}/x.png`,
      `${IDS.business}/../${otherBusiness}/${randomUUID()}.png`, `${IDS.business}/${"-".repeat(36)}.png`, `${IDS.business}/logo.png`, "",
    ]) expect(await setTheme(owner.userId, bad)).toMatchObject({ ok: false, code: "invalid_request" });
    expect(await setTheme(outsider.userId, valid)).toMatchObject({ ok: false, code: "forbidden" });
    expect(await setTheme(owner.userId, valid)).toMatchObject({ ok: true });
    const next = logoPath();
    expect(await setTheme(owner.userId, next)).toMatchObject({ ok: true, previous_logo: valid });
    expect(await setTheme(owner.userId, null)).toMatchObject({ ok: true, previous_logo: next });
  });

  test("foto: solo dentro del producto y con el formato generado", async () => {
    const set = (userId: string, path: string | null) => db.rpc(userId, "set_product_image_path", [productId, path], "aal2");
    const valid = photoPath();
    for (const bad of [
      photoPath("jpg"), photoPath("png"), `${IDS.business}/${randomUUID()}/${randomUUID()}.webp`,
      `${otherBusiness}/${productId}/${randomUUID()}.webp`, `${valid}\n`, `${IDS.business}/${productId}/${"-".repeat(36)}.webp`,
    ]) expect(await set(owner.userId, bad)).toMatchObject({ ok: false, code: "invalid_request" });
    expect(await set(outsider.userId, valid)).toMatchObject({ ok: false, code: "forbidden" });
    expect(await set(owner.userId, valid)).toMatchObject({ ok: true });
    expect(await set(owner.userId, null)).toMatchObject({ ok: true, previous_path: valid });
  });
});

test("la migración conserva objetos y rutas existentes, que se pueden volver a guardar", async () => {
  const old = await TestDb.create({ storage: true, stopBefore: MIGRATION });
  try {
    const product = randomUUID();
    const oldLogo = `${IDS.business}/${randomUUID()}.jpg`;
    const oldPhoto = `${IDS.business}/${product}/${randomUUID()}.png`;
    await old.admin("insert into public.businesses (id, name, slug, card_logo_path) values ($1, 'Negocio previo', 'negocio-previo', $2)", [IDS.business, oldLogo]);
    await old.admin("insert into public.products (id, business_id, name, category, price_cents, image_path) values ($1, $2, 'Producto previo', 'General', 1000, $3)", [product, IDS.business, oldPhoto]);
    const staff = await old.createStaff("owner", { branchAccess: false });
    // Antes de la migración, la sesión del owner sí escribía directo: es el hueco de H-14.
    await old.as(staff.userId, INSERT, ["business-logos", oldLogo]);
    await old.as(staff.userId, INSERT, ["product-photos", oldPhoto]);

    await old.applyMigration(MIGRATION);

    expect((await old.admin("select name from storage.objects")).length).toBe(2);
    await expect(old.as(staff.userId, INSERT, ["business-logos", `${IDS.business}/${randomUUID()}.png`])).rejects.toThrow(/row-level security/);
    expect(await old.rpc(staff.userId, "set_business_card_theme", [IDS.business, "#172b4d", "#f6bb54", "#ffffff", oldLogo])).toMatchObject({ ok: true, previous_logo: oldLogo });
    expect(await old.rpc(staff.userId, "set_product_image_path", [product, oldPhoto])).toMatchObject({ ok: true, previous_path: oldPhoto });
  } finally {
    await old.close();
  }
});
