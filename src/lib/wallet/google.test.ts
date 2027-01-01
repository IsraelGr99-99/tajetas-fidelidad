import { describe, expect, test, vi } from "vitest";
import type { WalletConfig } from "@/domain/wallet/config";

vi.mock("server-only", () => ({}));
const { buildLoyaltyClass, buildLoyaltyObject } = await import("./google");
const { shortText } = await import("@/domain/wallet/content");

const config: WalletConfig = {
  issuerId: "3388000000000000000", clientEmail: "wallet@proyecto.test", privateKey: "", mode: "demo", appUrl: "https://loyalty.test",
  supabaseUrl: "https://example.supabase.co", logoUrl: "https://example.supabase.co/logo.png", tokenUrl: "", apiUrl: "", saveUrl: "", simulated: false, onlyBusinesses: null,
};
const business = {
  business_slug: "estudio-uno", business_name: "Estudio Uno", program_name: "Tarjeta de sellos", background_color: "#0b3d2e", logo_path: null as string | null,
  stamps_required: 9, reward_description: "Una recompensa de cortesía", program: "open" as const,
};
const card = {
  public_serial: "0123456789abcdef0123456789abcdef", version: 3, stamps_balance: 4, rewards_balance: 1, display_name: "Lucía" as string | null, customer_active: true, stamps_required: 9,
};
const ids = { objectId: "3388.tarjeta-x", classId: "3388.negocio-x" };
const STORAGE = "https://example.supabase.co/storage/v1/object/public/business-logos/";

describe("clase del negocio", () => {
  test("lleva marca, regla y enlace: lo que cambia para todos a la vez", () => {
    const k = buildLoyaltyClass(config, "3388.negocio-x", business);
    expect(k).toMatchObject({
      id: "3388.negocio-x", issuerName: "Estudio Uno", programName: "Tarjeta de sellos", hexBackgroundColor: "#0b3d2e", reviewStatus: "UNDER_REVIEW",
      programLogo: { sourceUri: { uri: config.logoUrl } }, wideProgramLogo: null, heroImage: null,
      linksModuleData: { uris: [{ uri: "https://loyalty.test/c/estudio-uno/tarjeta" }] },
    });
    expect(k.textModulesData[0]).toMatchObject({ id: "regla", body: "Al juntar 9 sellos: Una recompensa de cortesía." });
  });

  test("imágenes opcionales del diseño, siempre por HTTPS", () => {
    const withImages = { ...business, logo_path: "n/logo.png", wide_logo_path: "n/ancho.png", cover_path: "n/portada.png" };
    expect(buildLoyaltyClass(config, "x", withImages)).toMatchObject({
      programLogo: { sourceUri: { uri: `${STORAGE}n/logo.png` } }, wideProgramLogo: { sourceUri: { uri: `${STORAGE}n/ancho.png` } }, heroImage: { sourceUri: { uri: `${STORAGE}n/portada.png` } },
    });
    expect(() => buildLoyaltyClass({ ...config, supabaseUrl: "http://127.0.0.1:1" }, "x", withImages)).toThrow(/HTTPS/);
    expect(() => buildLoyaltyClass({ ...config, logoUrl: null }, "x", business)).toThrow(/logotipo/);
  });

  test("negocio cerrado o en solo canje: el pase no promete sellos", () => {
    for (const program of ["closed", "redeem_only"] as const) expect(buildLoyaltyClass(config, "x", { ...business, program }).textModulesData[0].body).toMatch(/no está sumando sellos/);
  });

  test("textos largos: 20 caracteres, sin partir un emoji", () => {
    expect([...shortText("Panadería y Pastelería La Esperanza")]).toHaveLength(20);
    expect(shortText("🍞".repeat(25))).toBe(`${"🍞".repeat(19)}…`);
  });
});

describe("objeto de la tarjeta", () => {
  test("muestra el progreso, sin contacto ni código escaneable", () => {
    const o = buildLoyaltyObject(ids, card);
    expect(o).toMatchObject({ state: "ACTIVE", accountId: "01234567", accountName: "Lucía", loyaltyPoints: { balance: { string: "4 de 9" } }, secondaryLoyaltyPoints: { balance: { int: 1 } } });
    expect(o).not.toHaveProperty("barcode");
    expect(buildLoyaltyObject(ids, { ...card, stamps_balance: 10, stamps_required: 12 }).loyaltyPoints.balance.string).toBe("10/12");
  });

  test("un correo o teléfono escrito como nombre no sale de Loyalty; en una baja, tampoco el nombre", () => {
    for (const display_name of ["ana@correo.test", "222 123 4567", "Ana 2221234567", "", null]) expect(buildLoyaltyObject(ids, { ...card, display_name }).accountName).toBe("Cliente");
    expect(buildLoyaltyObject(ids, { ...card, display_name: "Ana 2" }).accountName).toBe("Ana 2");
    expect(buildLoyaltyObject(ids, { ...card, customer_active: false, pending_rewards: [{ reward_description: "Pan" }] })).toMatchObject({ state: "INACTIVE", accountName: "Cliente", textModulesData: [] });
  });

  test("lo ya ganado conserva su texto aunque el negocio cambie la regla", () => {
    const pending = ["Vieja", "Intermedia", "Tercera"].map((reward_description) => ({ reward_description }));
    expect(buildLoyaltyObject(ids, { ...card, rewards_balance: 5, pending_rewards: pending }).textModulesData).toEqual([
      { id: "por-canjear", header: "Por canjear", body: "1. Vieja\n2. Intermedia\n3. Tercera\nY 2 más." },
    ]);
  });
});
