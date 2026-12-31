import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { PALETTES, STAMP_ICONS, contrastRatio } from "@/domain/loyalty/branding";
import { IDS, type Json, TestDb } from "./harness";

/** ADR-046: logotipo ancho, portada e icono del sello. */
const OTHER = "00000000-0000-4000-8000-0000000000f7";
let db: TestDb;
let owner: string;

beforeAll(async () => {
  db = await TestDb.create();
  owner = (await db.createStaff("owner")).userId;
  await db.admin("insert into public.businesses (id, name, slug) values ($1, 'Otro negocio', 'otro-diseno')", [OTHER]);
  await db.setSubscription(OTHER);
});
afterAll(async () => { await db?.close(); });
beforeEach(async () => {
  await db.setSubscription(IDS.business);
  await db.admin("update public.businesses set card_logo_path = null, card_wide_logo_path = null, card_cover_path = null, card_stamp_icon = 'check' where id = $1", [IDS.business]);
});

const path = (business: string = IDS.business, ext = "png") => `${business}/${randomUUID()}.${ext}`;
type Design = { background?: string | null; secondary?: string | null; text?: string | null; icon?: string | null; images?: unknown };
const args = (d: Design = {}) => [IDS.business, d.background === undefined ? "#172b4d" : d.background, d.secondary === undefined ? "#f6bb54" : d.secondary,
  d.text === undefined ? "#ffffff" : d.text, d.icon === undefined ? "check" : d.icon, d.images === undefined ? "{}" : d.images === null ? null : JSON.stringify(d.images)];
const save = (d: Design = {}, user: string | null = owner, aal?: "aal1" | "aal2") => db.rpc(user, "set_business_card_design", args(d), aal);
const stored = async () => (await db.admin("select card_logo_path, card_wide_logo_path, card_cover_path, card_stamp_icon, card_background_color from public.businesses where id = $1", [IDS.business]))[0];

describe("quién puede", () => {
  test("anónimo: sin permiso de ejecución", async () => {
    await expect(save({}, null)).rejects.toThrow(/permission denied/);
  });
  test("personal, cliente, dueño de otro negocio y dueño sin segundo paso: rechazados sin cambiar nada", async () => {
    const before = await stored();
    const images = { cover: path() };
    const people = [(await db.createStaff("barista")).userId, (await db.createStaff("manager")).userId, (await db.createCustomer()).userId,
      (await db.createStaff("owner", { businessId: OTHER, branchAccess: false })).userId];
    for (const user of people) expect(await save({ images }, user, "aal2")).toEqual({ ok: false, code: "forbidden" });
    expect(await save({ images }, owner, "aal1")).toEqual({ ok: false, code: "forbidden" });
    expect(await save({ images }, (await db.createStaff("owner", { mfa: false })).userId, "aal2")).toEqual({ ok: false, code: "forbidden" });
    expect(await stored()).toEqual(before);
  });
  test("administrador con segundo paso sí", async () => {
    expect(await save({}, (await db.createStaff("admin")).userId)).toMatchObject({ ok: true });
  });
  test("con la suscripción cerrada no se cambia", async () => {
    await db.setSubscription(IDS.business, "courtesy", { suspended_at: "now()" });
    expect(await save({ icon: "paw" })).toMatchObject({ ok: false, code: "subscription_required" });
    expect(await stored()).toMatchObject({ card_stamp_icon: "check" });
  });
  test("nadie escribe las columnas directo", async () => {
    await expect(db.as(owner, "update public.businesses set card_cover_path = null where id = $1", [IDS.business])).rejects.toThrow(/permission denied/);
  });
});

describe("valores", () => {
  test("rutas de imagen: solo de este negocio, UUID v4, PNG y sin repetir", async () => {
    const good = path();
    const bad: unknown[] = [path(OTHER), path(IDS.business, "jpg"), path(IDS.business, "svg"), `${good}\n`, `${good}/x.png`, `../${good}`, `${IDS.business}/logo.png`,
      `${IDS.business}/11111111-1111-1111-8111-111111111111.png`, "", 5, true, {}, [good]];
    for (const key of ["logo", "wide_logo", "cover"]) for (const value of bad)
      expect({ key, value, r: await save({ images: { [key]: value } }) }).toEqual({ key, value, r: { ok: false, code: "invalid_request" } });
    for (const images of [{ logo: good, cover: good }, { otra: good }, { otra: null }, [], "x", null]) expect(await save({ images })).toEqual({ ok: false, code: "invalid_request" });
    // Una imagen en uso no se puede poner también en otro lugar.
    expect(await save({ images: { logo: good } })).toMatchObject({ ok: true });
    expect(await save({ images: { cover: good } })).toEqual({ ok: false, code: "invalid_request" });
    expect(await stored()).toMatchObject({ card_logo_path: good, card_cover_path: null });
  });
  test("icono: la lista de la app es la de la base", async () => {
    for (const icon of STAMP_ICONS) expect({ icon, r: await save({ icon }) }).toMatchObject({ icon, r: { ok: true } });
    for (const icon of ["tooth", "", "CHECK", "<svg>", null]) expect(await save({ icon })).toEqual({ ok: false, code: "invalid_request" });
  });
  test("colores: formato y contraste", async () => {
    for (const d of [{ background: "red" }, { text: "#fff" }, { secondary: null }]) expect(await save(d)).toEqual({ ok: false, code: "invalid_request" });
    expect(await save({ text: "#23395d" })).toEqual({ ok: false, code: "poor_contrast" });
    expect(await save({ secondary: "#23395d" })).toEqual({ ok: false, code: "poor_contrast" });
  });
  test("todas las paletas listas pasan en la base", async () => {
    for (const p of PALETTES) expect({ name: p.name, r: await save(p) }).toMatchObject({ name: p.name, r: { ok: true } });
  });
  test("la base y la app miden igual el contraste", async () => {
    for (const [a, b] of [["#172b4d", "#f6bb54"], ["#7f7f7f", "#ffffff"], ["#0a0a0a", "#0b0b0b"], ["#ff8800", "#004488"]]) {
      const [{ r }] = await db.admin<{ r: string }>("select private.card_contrast($1, $2) as r", [a, b]);
      expect(Number(r)).toBeCloseTo(contrastRatio(a, b), 6);
    }
  });
});

describe("guardar", () => {
  test("solo cambia lo que se nombra y dice qué archivos ya no se usan", async () => {
    const [logo, wide, cover, cover2] = [path(), path(), path(), path()];
    expect(await save({ images: { logo, wide_logo: wide, cover }, icon: "coffee" })).toEqual({ ok: true, replaced: [] });
    expect(await save({ background: "#0B3D2E" })).toEqual({ ok: true, replaced: [] });
    expect(await stored()).toEqual({ card_logo_path: logo, card_wide_logo_path: wide, card_cover_path: cover, card_stamp_icon: "check", card_background_color: "#0b3d2e" });
    expect(await save({ images: { cover: cover2 } })).toEqual({ ok: true, replaced: [cover] });
    expect(await save({ images: { wide_logo: null, cover: null } })).toEqual({ ok: true, replaced: [wide, cover2] });
    expect(await stored()).toMatchObject({ card_logo_path: logo, card_wide_logo_path: null, card_cover_path: null });
  });
  test("la app anterior guarda sin borrar los campos nuevos", async () => {
    const [wide, cover, logo] = [path(), path(), path()];
    await save({ images: { wide_logo: wide, cover }, icon: "flower" });
    expect(await db.rpc(owner, "set_business_card_theme", [IDS.business, "#0b3d2e", "#f6bb54", "#ffffff", logo])).toMatchObject({ ok: true });
    expect(await stored()).toEqual({ card_logo_path: logo, card_wide_logo_path: wide, card_cover_path: cover, card_stamp_icon: "flower", card_background_color: "#0b3d2e" });
  });
  test("la auditoría dice qué campos cambiaron, no su contenido", async () => {
    const cover = path();
    await save();
    await save({ images: { cover }, icon: "star" });
    const [log] = await db.admin<{ details: Json; actor_user_id: string }>("select details, actor_user_id from public.audit_log where action = 'business.card_design_set' order by id desc limit 1");
    expect(log).toEqual({ actor_user_id: owner, details: { fields: ["card_cover_path", "card_stamp_icon"] } });
    expect(JSON.stringify(log)).not.toContain(cover);
  });
});

test("la página pública y Wallet reciben los campos nuevos", async () => {
  const [wide, cover] = [path(), path()];
  const customer = await db.createCustomer();
  const wallet = async () => (await db.service<{ r: Json }>("select public.wallet_card_snapshot($1) as r", [customer.cardId]))[0].r;
  expect(await wallet()).toMatchObject({ logo_path: null, wide_logo_path: null, cover_path: null });
  await save({ images: { wide_logo: wide, cover }, icon: "paw" });
  expect(await db.rpc(null, "get_public_business", ["negocio-ejemplo"])).toMatchObject({ business: { card_wide_logo_path: wide, card_cover_path: cover, card_stamp_icon: "paw" } });
  expect(await wallet()).toMatchObject({ wide_logo_path: wide, cover_path: cover });
  await expect(db.as(owner, "select public.wallet_card_snapshot($1)", [customer.cardId])).rejects.toThrow(/permission denied/);
});

test("la migración no cambia los negocios que ya existen", async () => {
  const FILE = "20270107100000_diseno_tarjeta.sql";
  const old = await TestDb.create({ stopBefore: FILE });
  try {
    const logo = `${IDS.business}/${randomUUID()}.jpg`;
    await old.admin("insert into public.businesses (id, name, slug, card_logo_path) values ($1, 'Previo', 'previo', $2)", [IDS.business, logo]);
    const row = async () => (await old.admin<{ r: Json }>("select to_jsonb(b) as r from public.businesses b"))[0].r;
    const before = await row();
    await old.applyMigration(FILE);
    expect(await row()).toEqual({ ...before, card_wide_logo_path: null, card_cover_path: null, card_stamp_icon: "check" });
  } finally {
    await old.close();
  }
});
