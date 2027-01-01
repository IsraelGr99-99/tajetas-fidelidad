import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";
import { WalletSection } from "@/components/customer/WalletSection";

vi.mock("@/app/tarjeta/actions", () => ({ addToGoogleWalletAction: async () => ({ ok: false, error: "" }) }));
const show = (props: object = {}) => renderToStaticMarkup(createElement(WalletSection, { offered: true, testMode: false, hasGooglePass: false, apple: false, businessSlug: "cafe", ...props }));

test("Android: botón y quién confirma; nunca dice que ya se guardó ni promete Apple Wallet", () => {
  const page = show();
  expect(page).toMatch(/<button[^>]*>Guardar en Google Wallet<\/button>/);
  expect(page).toContain("Google te lo confirma en su pantalla");
  expect(page).not.toMatch(/Apple Wallet|próximamente|en pruebas/i);
  expect(show({ testMode: true })).toContain("Está en pruebas");
});

test("iPhone: una frase y ningún botón", () => {
  const page = show({ apple: true });
  expect(page).toContain("solo para teléfonos Android");
  expect(page).not.toContain("<button");
});

test("con pase guardado y programa en pausa no se ofrece agregarlo otra vez", () => {
  expect(show({ hasGooglePass: true })).toContain("Volver a guardar");
  expect(show({ hasGooglePass: true, offered: false })).not.toMatch(/<button|agrégala/);
});
