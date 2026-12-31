import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { IDS, TestDb } from "./harness";

const MIGRATION = "20261222110000_marca_por_negocio.sql";
const COLUMNS = `name, brand_headline, brand_description, brand_cta, brand_terms,
  privacy_responsible, privacy_address, privacy_email`;
let db: TestDb;

beforeAll(async () => { db = await TestDb.create(); });
afterAll(async () => { await db?.close(); });

type Values = Partial<Record<"name" | "headline" | "description" | "cta" | "terms" | "responsible" | "address" | "email", string | null>>;
const args = (v: Values = {}, businessId: string = IDS.business) => {
  const d = { name: "Negocio de ejemplo", headline: null, description: null, cta: null, terms: null, responsible: null, address: null, email: null, ...v };
  return [businessId, d.name, d.headline, d.description, d.cta, d.terms, d.responsible, d.address, d.email];
};
const read = async (id: string = IDS.business) => (await db.admin(`select ${COLUMNS} from public.businesses where id = $1`, [id]))[0];

describe("textos y datos de privacidad por negocio", () => {
  test("solo owner/admin del negocio con segundo factor puede escribir", async () => {
    const before = await read();
    const [{ id: other }] = await db.admin<{ id: string }>("insert into public.businesses (slug, name) values ('otra-marca', 'Otra marca') returning id");
    const owner = await db.createStaff("owner");
    const outsider = await db.createStaff("owner", { businessId: other, branchAccess: false });
    const manager = await db.createStaff("manager");
    const barista = await db.createStaff("barista");
    const customer = await db.createCustomer();

    for (const userId of [outsider.userId, manager.userId, barista.userId, customer.userId]) {
      expect(await db.rpc(userId, "set_business_brand", args({ name: "Intruso" }), "aal2")).toEqual({ ok: false, code: "forbidden" });
    }
    expect(await db.rpc(owner.userId, "set_business_brand", args({ name: "Sin segundo factor" }), "aal1")).toEqual({ ok: false, code: "forbidden" });
    await expect(db.rpc(null, "set_business_brand", args())).rejects.toThrow(/permission denied/);
    await expect(db.as(owner.userId, "update public.businesses set brand_headline = 'x' where id = $1", [IDS.business])).rejects.toThrow(/permission denied/);
    expect(await read()).toEqual(before);
  });

  test("guarda texto limpio, lo hace público y audita solo los nombres de los campos", async () => {
    const admin = await db.createStaff("admin");
    expect(await db.rpc(admin.userId, "set_business_brand", args({
      name: "  Estudio Uno ", headline: "Vuelve y gana", terms: "Una por visita.\r\nNo acumulable.\n", email: "Datos@Estudio.test", cta: "  ",
    }))).toEqual({ ok: true });
    // Lo que ve cualquiera en la página pública (ADR-039).
    expect((await db.rpc(null, "get_public_business", ["negocio-ejemplo"])).business).toMatchObject({
      name: "Estudio Uno", brand_headline: "Vuelve y gana", brand_description: null, brand_cta: null,
      brand_terms: "Una por visita.\nNo acumulable.", privacy_responsible: null, privacy_address: null, privacy_email: "datos@estudio.test",
    });
    const [log] = await db.admin<{ actor_user_id: string; details: unknown }>(
      "select actor_user_id, details from public.audit_log where action = 'business.brand_set' order by created_at desc limit 1");
    expect(log).toEqual({ actor_user_id: admin.userId, details: { fields: ["brand_headline", "brand_terms", "name", "privacy_email"] } });
  });

  test.each<[string, Values]>([
    ["nombre vacío", { name: " " }],
    ["nombre nulo", { name: null }],
    ["nombre con etiqueta", { name: "<b>Uno</b>" }],
    ["título largo", { headline: "a".repeat(81) }],
    ["título con etiqueta", { headline: "<script>alert(1)</script>" }],
    ["descripción con salto de línea", { description: "uno\ndos" }],
    ["descripción larga", { description: "a".repeat(281) }],
    ["botón largo", { cta: "a".repeat(31) }],
    ["condiciones con tabulador", { terms: "uno\tdos" }],
    ["condiciones largas", { terms: "a".repeat(1001) }],
    ["responsable con etiqueta", { responsible: "ACME <x>" }],
    ["domicilio largo", { address: "a".repeat(241) }],
    ["correo inválido", { email: "correo" }],
  ])("rechaza %s sin cambiar nada", async (_, values) => {
    const owner = await db.createStaff("owner");
    // El registro del negocio de ejemplo está abierto: sus datos de privacidad no se pueden vaciar (ADR-043).
    const [{ email }] = await db.admin<{ email: string | null }>("select privacy_email as email from public.businesses where id = $1", [IDS.business]);
    const before = await read();
    expect(await db.rpc(owner.userId, "set_business_brand", args({ email, ...values }))).toEqual({ ok: false, code: "invalid_request" });
    expect(await read()).toEqual(before);
  });

  test("Wallet recibe programa, color y logotipo del negocio", async () => {
    const customer = await db.createCustomer();
    await db.admin("update public.businesses set card_background_color = '#0b3d2e' where id = $1", [IDS.business]);
    const [{ r }] = await db.service<{ r: unknown }>("select public.wallet_card_snapshot($1) as r", [customer.cardId]);
    expect(r).toMatchObject({ program_name: "Tarjeta de sellos", background_color: "#0b3d2e", logo_path: null, business_slug: "negocio-ejemplo", stamps_required: 9 });
    await expect(db.as(customer.userId, "select public.wallet_card_snapshot($1)", [customer.cardId])).rejects.toThrow(/permission denied/);
  });
});

test("la migración no cambia los datos existentes", async () => {
  const old = await TestDb.create({ stopBefore: MIGRATION });
  try {
    await old.admin("insert into public.businesses (slug, name) values ('uno', 'Uno'), ('dos', 'Dos')");
    const before = await old.admin<{ row: object }>("select to_jsonb(b) as row from public.businesses b order by slug");
    await old.applyMigration(MIGRATION);
    const after = await old.admin<{ row: object }>("select to_jsonb(b) as row from public.businesses b order by slug");
    const empty = { brand_headline: null, brand_description: null, brand_cta: null, brand_terms: null, privacy_responsible: null, privacy_address: null, privacy_email: null };
    expect(after.map((r) => r.row)).toEqual(before.map((r) => ({ ...r.row, ...empty })));
  } finally {
    await old.close();
  }
});
