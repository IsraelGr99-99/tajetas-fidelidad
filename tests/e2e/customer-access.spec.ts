import { expect, test } from "@playwright/test";
import { NOT_CONFIGURED_REASON, supabaseConfigured } from "./env";

/**
 * Acceso del cliente sin enviar correos reales (para no generar rebotes en el
 * proveedor de correo). El envío y la verificación del código se prueban a mano.
 */
test("la tarjeta exige sesión", async ({ page }) => {
  await page.goto("/tarjeta", { waitUntil: "domcontentloaded" });
  await expect(page).toHaveURL(/\/tarjeta\/acceso$/);
  await expect(page.getByRole("heading", { name: "Entra o crea tu tarjeta" })).toBeVisible();
});

test("la tarjeta de otro negocio conserva su ruta de acceso", async ({ page }) => {
  await page.goto("/c/cafe-nomada/tarjeta", { waitUntil: "domcontentloaded" });
  await expect(page).toHaveURL(/\/c\/cafe-nomada\/tarjeta\/acceso$/);
});

test("sin Supabase, el acceso del cliente muestra el estado no configurado y ningún formulario", async ({ page }) => {
  test.skip(supabaseConfigured, "Solo aplica sin configuración pública de Supabase");
  await page.goto("/tarjeta/acceso", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("alert").filter({ hasText: "Integración no configurada." })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Tu correo" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Enviarme el código" })).toHaveCount(0);
});

test("correo por defecto; teléfono deshabilitado mientras no haya SMS", async ({ page }) => {
  test.skip(!supabaseConfigured, NOT_CONFIGURED_REASON);
  await page.goto("/tarjeta/acceso", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("radio", { name: "Correo" })).toBeChecked();
  await expect(page.getByRole("radio", { name: "Teléfono" })).toBeDisabled();
  await expect(page.getByText("Por ahora el registro es solo con correo.")).toBeVisible();
});

test("valida el correo antes de enviar", async ({ page }) => {
  test.skip(!supabaseConfigured, NOT_CONFIGURED_REASON);
  await page.goto("/tarjeta/acceso", { waitUntil: "domcontentloaded" });
  await page.getByLabel("Tu correo").fill("ana@");
  await page.getByRole("button", { name: "Enviarme el código" }).click();
  await expect(page.locator("form").getByRole("alert")).toContainText("Escribe un correo válido");
});

test("el aviso de privacidad está publicado y marcado como borrador", async ({ page }) => {
  await page.goto("/privacidad");
  await expect(page.getByRole("heading", { level: 1, name: "Aviso de privacidad" })).toBeVisible();
  await expect(page.getByRole("note")).toContainText("pendiente de revisión legal");
});

test("desde la página de Café Nómada se llega al registro", async ({ page }) => {
  await page.goto("/c/cafe-nomada");
  await page.getByRole("link", { name: "Quiero mi tarjeta" }).click();
  // La página de acceso consulta la sesión en Supabase: dar margen a la red.
  await expect(page).toHaveURL(/\/tarjeta\/acceso$/, { timeout: 15_000 });
});

test("el acceso distingue la tarjeta de ejemplo del formulario real sin desbordarse", async ({ page }) => {
  await page.goto("/tarjeta/acceso", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { level: 1, name: "Entra o crea tu tarjeta" })).toBeVisible();
  await expect(page.getByRole("figure", { name: /Tarjeta de fidelidad de ejemplo/ })).toBeVisible();
  await expect(page.getByText("Tus sellos reales aparecen después de entrar.")).toBeVisible();
  if (supabaseConfigured) await expect(page.getByRole("textbox", { name: "Tu correo" })).toBeVisible();
  else await expect(page.getByRole("alert").filter({ hasText: "Integración no configurada." })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
