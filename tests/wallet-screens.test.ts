import { type ComponentProps, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";
import { WalletSection } from "@/components/customer/WalletSection";
import { walletDevice } from "@/domain/wallet/device";

vi.mock("@/app/tarjeta/actions", () => ({ addToGoogleWalletAction: async () => ({ ok: false, error: "" }) }));
type Props = ComponentProps<typeof WalletSection>;
const google = { offered: true, testMode: false, saved: false };
const apple = { offered: true, saved: false };
const off = { offered: false, saved: false };
const show = (props: Partial<Props> = {}) => renderToStaticMarkup(createElement(WalletSection, { google, apple: off, device: "android", businessSlug: "cafe", ...props }));

describe("sin Apple Wallet todo sigue igual", () => {
  test("Android: botón y quién confirma; nunca dice que ya se guardó ni promete Apple Wallet", () => {
    const page = show();
    expect(page).toMatch(/<button[^>]*>Guardar en Google Wallet<\/button>/);
    expect(page).toContain("Google te lo confirma en su pantalla");
    expect(page).not.toMatch(/Apple Wallet|próximamente|en pruebas/i);
    expect(show({ google: { ...google, testMode: true } })).toContain("Está en pruebas");
  });

  test("iPhone: una frase y ningún botón", () => {
    const page = show({ device: "apple" });
    expect(page).toContain("solo para teléfonos Android");
    expect(page).not.toMatch(/<button|<a |Apple Wallet/);
  });

  test("con pase guardado y programa en pausa no se ofrece agregarlo otra vez", () => {
    expect(show({ google: { ...google, saved: true } })).toContain("Volver a guardar");
    expect(show({ google: { ...google, offered: false, saved: true } })).not.toMatch(/<button|agrégala/);
  });

  test("sin ninguno, no aparece nada", () => {
    for (const device of ["android", "apple", "other"] as const) expect(show({ device, google: { ...google, offered: false } })).toBe("");
  });
});

describe("con Apple Wallet", () => {
  test("cada teléfono ve el suyo; un equipo de escritorio ve los dos", () => {
    expect(show({ device: "apple", apple })).toMatch(/<a href="\/c\/cafe\/tarjeta\/pase-apple"[^>]*>Agregar a Apple Wallet<\/a>/);
    expect(show({ device: "apple", apple })).not.toContain("Google");
    expect(show({ apple })).not.toContain("Apple");
    const desk = show({ device: "other", apple });
    for (const part of ["Agregar a Apple Wallet", "Guardar en Google Wallet", "Abre esta página en tu iPhone"]) expect(desk).toContain(part);
    expect(show({ google: { ...google, offered: false }, apple })).toBe("");
  });

  test("ya guardada, en pausa y con error", () => {
    expect(show({ device: "apple", apple: { offered: true, saved: true } })).toContain("Volver a agregar");
    expect(show({ device: "apple", apple: { offered: false, saved: true } })).not.toMatch(/<a |agrégala/);
    expect(show({ device: "apple", apple, returned: "programa" })).toContain("no está sumando sellos");
    for (const returned of ["otro", "constructor", "<script>"]) expect(show({ device: "apple", apple, returned })).toMatch(/role="alert"><p[^>]*>No pudimos preparar/);
    expect(show({ device: "apple", returned: "error" })).not.toContain("No pudimos");
  });
});

test("qué aparato es: un iPad reciente se presenta como Mac con pantalla táctil", () => {
  const mac = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)";
  expect([walletDevice("Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X)"), walletDevice(mac, 5), walletDevice(mac), walletDevice("Mozilla/5.0 (Linux; Android 16; Pixel 9)"), walletDevice(null)])
    .toEqual(["apple", "apple", "other", "android", "other"]);
});
