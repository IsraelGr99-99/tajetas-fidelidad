import { expect, test } from "@playwright/test";
import { supabaseConfigured } from "./env";

/** Sin base, el registro no puede estar abierto: se comprueba el estado honesto. El recorrido completo se prueba contra Supabase local. */
test.describe("registro de negocios", () => {
  test.skip(supabaseConfigured, "Con una base conectada el estado depende de su interruptor");

  test("sin base explica que no está disponible, sin formulario", async ({ page }) => {
    await page.goto("/registro");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("El registro no está disponible");
    await expect(page.getByRole("status").filter({ hasText: "Registro no disponible." })).toBeVisible();
    await expect(page.getByRole("textbox")).toHaveCount(0);
  });

  test("ni la portada ni el acceso enlazan a un registro que no está abierto", async ({ page }) => {
    for (const path of ["/", "/en", "/entrar"]) {
      await page.goto(path, { waitUntil: "domcontentloaded" });
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expect(page.locator('a[href="/registro"]')).toHaveCount(0);
    }
  });
});

test("los textos legales se declaran borrador y no inventan datos ni precio", async ({ page }) => {
  for (const path of ["/terminos", "/privacidad"]) {
    await page.goto(path);
    await expect(page.getByRole("note")).toContainText("Borrador pendiente de revisión legal");
    await expect(page.locator("main")).toContainText("pendientes de definir en la revisión legal");
    await expect(page.locator("main")).not.toContainText(/\$\s?\d|MXN/);
  }
});

test("registro y textos legales caben en 360 px", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  for (const path of ["/registro", "/terminos", "/privacidad"]) {
    await page.goto(path);
    expect({ path, wide: await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth) }).toEqual({ path, wide: 0 });
  }
});

test("el alta de negocios de demostración ya no existe (ADR-043)", async ({ page }) => {
  await page.goto("/negocio/nuevo");
  await expect(page).toHaveURL(/\/entrar/);
});
