import { expect, test } from "@playwright/test";
import { NOT_CONFIGURED_REASON, supabaseConfigured } from "./env";

/**
 * Flujos de acceso del personal sin credenciales reales. El inicio de sesión exitoso
 * se prueba manualmente con una cuenta de personal (no se guardan contraseñas en pruebas).
 */
test("la consola exige sesión y conserva el destino", async ({ page }) => {
  await page.goto("/negocio/programa");
  const url = new URL(page.url());
  expect(url.pathname).toBe("/entrar");
  expect(url.searchParams.get("siguiente")).toBe("/negocio/programa");
  await expect(page.getByRole("heading", { name: "Entra a Loyalty" })).toBeVisible();
});

test("un destino externo en ?siguiente se ignora", async ({ page }) => {
  await page.goto("/entrar?siguiente=https://malicioso.example");
  await expect(page.getByRole("heading", { name: "Entra a Loyalty" })).toBeVisible();
});

test("sin Supabase, el acceso del personal muestra el estado no configurado y ningún formulario", async ({ page }) => {
  test.skip(supabaseConfigured, "Solo aplica sin configuración pública de Supabase");
  await page.goto("/entrar");
  await expect(page.getByRole("alert").filter({ hasText: "Acceso no disponible." })).toContainText("todavía no está configurado");
  await expect(page.getByRole("button", { name: "Iniciar sesión" })).toHaveCount(0);
});

test("validación local: campos vacíos", async ({ page }) => {
  test.skip(!supabaseConfigured, NOT_CONFIGURED_REASON);
  await page.goto("/entrar");
  await page.getByRole("button", { name: "Contraseña" }).click();
  await page.getByRole("button", { name: "Iniciar sesión" }).click();
  // Next agrega su propio anunciador de rutas con role="alert"; se busca dentro del formulario.
  await expect(page.locator("form").getByRole("alert")).toHaveText("Escribe tu correo y tu contraseña.");
});

test("el acceso identifica Loyalty, distingue personal de clientes y cabe en móvil", async ({ page }) => {
  await page.goto("/entrar");
  await expect(page.getByRole("heading", { name: "Entra a Loyalty" })).toBeVisible();
  if (supabaseConfigured) {
    await expect(page.getByRole("button", { name: "Código por correo" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("button", { name: "Contraseña" })).toBeVisible();
  } else {
    await expect(page.getByRole("alert").filter({ hasText: "Acceso no disponible." })).toBeVisible();
  }
  await expect(page.getByRole("link", { name: /tarjeta de cliente/i })).toBeVisible();
  const fits = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
  expect(fits).toBe(true);
});

test("credenciales inválidas muestran un mensaje genérico", async ({ page }) => {
  test.skip(!process.env.NEXT_PUBLIC_SUPABASE_URL, "Requiere Supabase configurado");
  test.skip(Boolean(process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY), "CAPTCHA real activo; usar llaves de prueba para CI");
  await page.goto("/entrar");
  await page.getByRole("button", { name: "Contraseña" }).click();
  await page.getByLabel("Correo", { exact: true }).fill("no-existe@ejemplo.test");
  await page.getByLabel("Contraseña", { exact: true }).fill("ContrasenaIncorrecta123");
  await page.getByRole("button", { name: "Iniciar sesión" }).click();
  await expect(page.locator("form").getByRole("alert")).toHaveText(/Correo o contraseña incorrectos\.|Demasiados intentos/, {
    timeout: 20_000, // viaja a Supabase Auth real
  });
  await expect(page).toHaveURL(/\/entrar/);
});

test("código por correo: misma respuesta para correos no autorizados (no revela quién es personal)", async ({ page }) => {
  test.skip(!process.env.SUPABASE_SECRET_KEY, "Requiere la llave secreta del servidor");
  // Con CAPTCHA real activo, Turnstile puede marcar al navegador automatizado como bot.
  // Para probar este flujo en CI, usar las llaves de prueba de Cloudflare (docs/despliegue.md).
  test.skip(Boolean(process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY), "CAPTCHA real activo");
  await page.goto("/entrar");
  await page.getByRole("button", { name: "Código por correo" }).click();
  // Correo distinto por corrida: el servidor limita a 5 solicitudes por correo y hora.
  await page.getByLabel("Tu correo en Loyalty").fill(`nadie-${Date.now()}-${Math.floor(Math.random() * 1e6)}@ejemplo.test`);
  await page.getByRole("button", { name: "Enviarme el código" }).click();
  await expect(page.getByText(/está autorizado para el personal, te llegará un código/)).toBeVisible({ timeout: 20_000 });
});

test("sin sesión, la página de sin acceso manda al login", async ({ page }) => {
  await page.goto("/sin-acceso");
  await expect(page).toHaveURL(/\/entrar/);
});

test.describe("las secciones de la consola requieren sesión", () => {
  for (const path of ["/inicio", "/barra", "/movimientos", "/negocio", "/negocio/programa", "/negocio/clientes", "/negocio/suscripcion", "/cuenta", "/plataforma", "/plataforma/negocios", "/plataforma/bitacora", "/plataforma/servicio", "/plataforma/nuevo", "/plataforma/negocios/00000000-0000-4000-8000-000000000001"]) {
    test(`${path} redirige al login`, async ({ page }) => {
      await page.goto(path);
      const url = new URL(page.url());
      expect(url.pathname).toBe("/entrar");
      expect(url.searchParams.get("siguiente")).toBe(path);
    });
  }
});

test("el panel de plataforma no muestra nada sin sesión", async ({ page }) => {
  for (const path of ["/plataforma", "/plataforma/bitacora", "/plataforma/servicio", "/plataforma/verificacion", "/plataforma/negocios/00000000-0000-4000-8000-000000000001/cartel"]) {
    await page.goto(path);
    expect(new URL(page.url()).pathname).toBe("/entrar");
    await expect(page.getByRole("heading", { name: "Entra a Loyalty" })).toBeVisible();
    await expect(page.getByText("Loyalty · Plataforma")).toHaveCount(0);
  }
});

test("la caja y el enlace anterior al catálogo ya no existen (ADR-035, ADR-042)", async ({ request }) => {
  for (const path of ["/caja", "/personal/admin/catalogo"]) expect((await request.get(path, { maxRedirects: 0 })).status()).toBe(404);
});

test.describe("las rutas anteriores siguen funcionando", () => {
  for (const [from, to] of [
    ["/personal/ingresar", "/entrar"],
    ["/personal/visita", "/barra"],
    ["/personal/admin/campana", "/negocio/programa"],
  ]) {
    test(`${from} → ${to}`, async ({ request }) => {
      const res = await request.get(from, { maxRedirects: 0 });
      expect([307, 308]).toContain(res.status());
      expect(new URL(res.headers().location, "http://x").pathname).toBe(to);
    });
  }
});
