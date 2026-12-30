import { describe, expect, test } from "vitest";
import {
  GENERIC_REWARD, type PlatformBusiness, businessPublicUrl, createBusinessSchema, isLocalUrl, launchChecklist, ownerInviteMessage,
  platformBusinessSchema, platformContextSchema, platformErrorMessage, slugSchema,
} from "./business";

const valid = {
  name: " Heladería Sol ", slug: "heladeria-sol", branchName: "Centro", stampsRequired: "10",
  rewardDescription: "Un helado sencillo", ownerName: "Ana", ownerEmail: " Ana@Correo.test ",
};
const firstError = (change: Partial<typeof valid>) => {
  const r = createBusinessSchema.safeParse({ ...valid, ...change });
  return r.success ? null : String(r.error.issues[0].path[0]);
};

describe("alta de un negocio", () => {
  test("recorta, normaliza el correo y convierte los sellos", () => {
    expect(createBusinessSchema.parse(valid)).toEqual({ ...valid, name: "Heladería Sol", stampsRequired: 10, ownerEmail: "ana@correo.test" });
  });
  test.each<[Partial<typeof valid>, string]>([
    [{ name: "A" }, "name"], [{ name: "a".repeat(121) }, "name"], [{ name: "<b>Sol</b>" }, "name"],
    [{ slug: "" }, "slug"], [{ slug: "Con Espacios" }, "slug"], [{ slug: "../admin" }, "slug"],
    [{ branchName: "" }, "branchName"],
    [{ stampsRequired: "0" }, "stampsRequired"], [{ stampsRequired: "51" }, "stampsRequired"], [{ stampsRequired: "1.5" }, "stampsRequired"], [{ stampsRequired: "" }, "stampsRequired"],
    [{ rewardDescription: "ab" }, "rewardDescription"], [{ ownerName: " " }, "ownerName"], [{ ownerEmail: "ana" }, "ownerEmail"],
  ])("rechaza %j", (change, field) => expect(firstError(change)).toBe(field));
});

const business: PlatformBusiness = {
  id: "00000000-0000-4000-8000-000000000001", slug: "sol", name: "Sol", is_demo: false, enrollment_open: false, created_at: "2026-12-31T00:00:00Z",
  has_logo: false, brand_headline: null, brand_description: null, privacy_responsible: null, privacy_address: null, privacy_email: null,
  program: { version: 1, stamps_required: 10, reward_description: GENERIC_REWARD }, has_owner: false, owner_invitation: null,
  counts: { branches: 1, staff: 0, products: 1, eligible_products: 0, customers: 0, cards: 0 },
};
const pending = (b: PlatformBusiness) => launchChecklist(b).filter((s) => !s.done).map((s) => s.id);

describe("puesta en marcha", () => {
  test("recién creado: todo pendiente, y dice qué falta", () => {
    expect(pending(business)).toEqual(["owner", "brand", "privacy", "program", "products", "enrollment"]);
    expect(launchChecklist({ ...business, privacy_email: "a@b.test" }).find((s) => s.id === "privacy")?.detail).toMatch(/responsable, domicilio\./);
    expect(pending({ ...business, program: null })).toContain("program");
  });
  test("cada paso depende solo de su dato", () => {
    expect(pending({ ...business, has_owner: true, counts: { ...business.counts, eligible_products: 2 } })).toEqual(["brand", "privacy", "program", "enrollment"]);
    expect(pending({ ...business, has_logo: true })).toContain("brand"); // falta la descripción
    expect(pending({
      ...business, has_owner: true, has_logo: true, brand_description: "Helados", privacy_responsible: "Sol SA", privacy_address: "Calle 1", privacy_email: "a@b.test",
      program: { version: 1, stamps_required: 5, reward_description: "Un helado" }, counts: { ...business.counts, eligible_products: 1 }, enrollment_open: true,
    })).toEqual([]);
  });
});

describe("enlace público", () => {
  test("combina la dirección de la app con el slug validado", () => {
    expect(businessPublicUrl("https://loyalty.iautomexa.com", "heladeria-sol")).toBe("https://loyalty.iautomexa.com/c/heladeria-sol");
    for (const slug of ["", "../entrar", "a?b", "//x.test", "Sol"]) {
      expect(() => businessPublicUrl("https://loyalty.iautomexa.com", slug)).toThrow("Negocio inválido");
      expect(slugSchema.safeParse(slug).success).toBe(false);
    }
  });
  test("detecta direcciones que solo funcionan en este equipo", () => {
    for (const url of ["http://localhost:3000/c/a", "http://127.0.0.1/c/a", "http://[::1]:3000/", "http://app.localhost/"]) expect(isLocalUrl(url)).toBe(true);
    for (const url of ["https://loyalty.iautomexa.com/c/a", "https://localhost.example/"]) expect(isLocalUrl(url)).toBe(false);
  });
});

test("los contratos rechazan respuestas incompletas", () => {
  expect(platformBusinessSchema.safeParse(business).success).toBe(true);
  expect(platformBusinessSchema.safeParse({ ...business, counts: undefined }).success).toBe(false);
  expect(platformContextSchema.safeParse({ ok: true, is_admin: true }).success).toBe(false);
});

test("mensajes: específicos del panel, comunes y desconocidos sin detalles internos", () => {
  expect(platformErrorMessage("has_cards")).toMatch(/Ya hay tarjetas/);
  expect(platformErrorMessage("rate_limited")).toMatch(/Demasiados intentos/);
  expect(platformErrorMessage("23505")).toMatch(/Algo salió mal/);
});

test("el mensaje para el dueño lleva el enlace de acceso y su correo", () => {
  const text = ownerInviteMessage({ businessName: "Sol", ownerName: "Ana", email: "ana@correo.test", loginUrl: "https://x.test/entrar" });
  expect(text).toContain("https://x.test/entrar");
  expect(text).toContain("ana@correo.test");
});
