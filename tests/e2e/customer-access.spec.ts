import { expect, test } from "@playwright/test";
import { BUSINESS_PATH, NOT_CONFIGURED_REASON, supabaseConfigured } from "./env";

/**
 * Acceso del cliente sin enviar correos reales (para no generar rebotes en el
 * proveedor de correo). El envío y la verificación del código se prueban a mano.
 */
test("la tarjeta de un negocio exige sesión y conserva su ruta de acceso", async ({ page }) => {
  await page.goto(`${BUSINESS_PATH}/tarjeta`, { waitUntil: "domcontentloaded" });
  await expect(page).toHaveURL(new RegExp(`${BUSINESS_PATH}/tarjeta/acceso$`));
  await expect(page.getByRole("heading", { name: "Entra o crea tu tarjeta" })).toBeVisible();
});

test("sin negocio ni sesión, /tarjeta pide abrir el enlace del negocio", async ({ page }) => {
  // Los enlaces anteriores a /tarjeta/acceso llegan a la misma página.
  for (const path of ["/tarjeta", "/tarjeta/acceso"]) {
    await page.goto(path, { waitUntil: "domcontentloaded" });
    await expect(page).toHaveURL(/\/tarjeta$/);
    await expect(page.getByRole("heading", { level: 1, name: "Abre el enlace de tu negocio" })).toBeVisible();
  }
});

test("un slug inválido da 404 en todas las rutas del negocio", async ({ request }) => {
  for (const path of ["", "/tarjeta/acceso", "/privacidad"]) {
    expect((await request.get(`/c/No--Valido${path}`)).status(), path).toBe(404);
  }
});

test("un slug válido que no existe da 404", async ({ request }) => {
  test.skip(!supabaseConfigured, "Saber si un slug válido existe requiere base de datos");
  expect((await request.get("/c/este-negocio-no-existe")).status()).toBe(404);
});

test("sin Supabase, el acceso del cliente muestra el estado no configurado y ningún formulario", async ({ page }) => {
  test.skip(supabaseConfigured, "Solo aplica sin configuración pública de Supabase");
  await page.goto(`${BUSINESS_PATH}/tarjeta/acceso`, { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("alert").filter({ hasText: "Tarjetas no disponibles." })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Tu correo" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Enviarme el código" })).toHaveCount(0);
});

test("correo por defecto; teléfono deshabilitado mientras no haya SMS", async ({ page }) => {
  test.skip(!supabaseConfigured, NOT_CONFIGURED_REASON);
  await page.goto(`${BUSINESS_PATH}/tarjeta/acceso`, { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("radio", { name: "Correo" })).toBeChecked();
  await expect(page.getByRole("radio", { name: "Teléfono" })).toBeDisabled();
  await expect(page.getByText("Por ahora el registro es solo con correo.")).toBeVisible();
});

test("valida el correo antes de enviar", async ({ page }) => {
  test.skip(!supabaseConfigured, NOT_CONFIGURED_REASON);
  await page.goto(`${BUSINESS_PATH}/tarjeta/acceso`, { waitUntil: "domcontentloaded" });
  await page.getByLabel("Tu correo").fill("ana@");
  await page.getByRole("button", { name: "Enviarme el código" }).click();
  await expect(page.locator("form").getByRole("alert")).toContainText("Escribe un correo válido");
});

test("el aviso de privacidad está publicado y marcado como borrador", async ({ page }) => {
  await page.goto("/privacidad");
  await expect(page.getByRole("heading", { level: 1, name: "Aviso de privacidad" })).toBeVisible();
  await expect(page.getByRole("note")).toContainText("pendiente de revisión legal");
});

test("el aviso del negocio dice qué datos faltan y sigue siendo un borrador", async ({ page }) => {
  await page.goto(`${BUSINESS_PATH}/privacidad`);
  await expect(page.getByRole("heading", { level: 1, name: /^Aviso de privacidad de / })).toBeVisible();
  await expect(page.getByRole("note")).toContainText("pendiente de revisión legal");
  if (!supabaseConfigured) await expect(page.getByRole("alert").filter({ hasText: "Aviso incompleto." })).toContainText("domicilio");
});

test("desde la página del negocio se llega al acceso", async ({ page }) => {
  await page.goto(BUSINESS_PATH);
  await page.getByRole("link", { name: "Mi tarjeta", exact: true }).click();
  // La página de acceso consulta la sesión en Supabase: dar margen a la red.
  await expect(page).toHaveURL(new RegExp(`${BUSINESS_PATH}/tarjeta/acceso$`), { timeout: 15_000 });
});

test("el acceso distingue la tarjeta de ejemplo del formulario real sin desbordarse", async ({ page }) => {
  await page.goto(`${BUSINESS_PATH}/tarjeta/acceso`, { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { level: 1, name: "Entra o crea tu tarjeta" })).toBeVisible();
  // La tarjeta de ejemplo usa la regla vigente: sin base no hay regla y no se promete nada (QA-05).
  await expect(page.getByRole("figure", { name: /Tarjeta de fidelidad de ejemplo/ })).toHaveCount(supabaseConfigured ? 1 : 0);
  await expect(page.getByText("Tus sellos reales aparecen después de entrar.")).toHaveCount(supabaseConfigured ? 1 : 0);
  if (supabaseConfigured) await expect(page.getByRole("textbox", { name: "Tu correo" })).toBeVisible();
  else await expect(page.getByRole("alert").filter({ hasText: "Tarjetas no disponibles." })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
