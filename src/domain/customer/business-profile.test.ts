import { describe, expect, test } from "vitest";
import { EMPTY_BRAND, businessBrandSchema, missingPrivacyData, publicTexts } from "./business-profile";

const form = { name: "Estudio Uno", headline: "", description: "", cta: "", terms: "", privacyResponsible: "", privacyAddress: "", privacyEmail: "" };

describe("marca por negocio", () => {
  test("los campos vacíos quedan sin configurar y el texto se limpia", () => {
    expect(businessBrandSchema.parse({ ...form, name: "  Estudio Uno ", terms: "Una por visita.\r\nNo acumulable.\n", privacyEmail: "Datos@Uno.MX" }))
      .toEqual({ ...EMPTY_BRAND, name: "Estudio Uno", terms: "Una por visita.\nNo acumulable.", privacyEmail: "datos@uno.mx" });
  });

  test.each([
    { name: "A" }, { name: "<b>Uno</b>" }, { headline: "a".repeat(81) }, { headline: "uno\ndos" }, { cta: "a".repeat(31) },
    { terms: "<script>" }, { terms: "a\u0007b" }, { privacyEmail: "correo" }, { privacyAddress: "a".repeat(241) },
  ])("rechaza %o", (change) => {
    expect(businessBrandSchema.safeParse({ ...form, ...change }).success).toBe(false);
  });

  test("usa textos genéricos con el nombre del negocio hasta que escriba los suyos", () => {
    expect(publicTexts("Estudio Uno", EMPTY_BRAND).headline).toBe("Tus visitas a Estudio Uno cuentan.");
    expect(publicTexts("Estudio Uno", { ...EMPTY_BRAND, headline: "Vuelve y gana", cta: "Empezar" })).toMatchObject({ headline: "Vuelve y gana", cta: "Empezar" });
  });

  test("dice qué datos de privacidad faltan", () => {
    expect(missingPrivacyData(EMPTY_BRAND)).toHaveLength(3);
    expect(missingPrivacyData({ privacyResponsible: "Uno SA", privacyAddress: "Calle 1", privacyEmail: null })).toEqual(["correo para ejercer tus derechos"]);
    expect(missingPrivacyData({ privacyResponsible: "Uno SA", privacyAddress: "Calle 1", privacyEmail: "a@b.mx" })).toEqual([]);
  });
});
