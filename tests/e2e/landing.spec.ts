import { expect, test } from "@playwright/test";
import { BUSINESS_PATH, supabaseConfigured } from "./env";

test("la portada vende solo lealtad y ofrece una demo guiada", async ({ page, isMobile }) => {
  await page.goto("/");
  await expect(page).toHaveTitle(/Loyalty de iautomexa/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Haz que tus clientes quieran volver.");
  await expect(page.getByRole("link", { name: "Una tecnología de iautomexa", exact: true })).toHaveAttribute("href", "https://iautomexa.com/");
  await expect(page.getByRole("link", { name: "Solicitar demo guiada" }).first()).toHaveAttribute("href", "https://iautomexa.com/contacto/");
  await expect(page.getByRole("link", { name: "Ver cómo funciona" }).first()).toHaveAttribute("href", "#sistema");
  await expect(page.getByRole("figure", { name: /Vista ilustrativa de la consola/ })).toContainText("Vista ilustrativa");
  await expect(page.locator("#sistema ol > li")).toHaveCount(6);
  await expect(page.locator("#funciones article")).toHaveCount(8);
  // No se promete lo que ya no se vende (caja, inventario, finanzas) ni lo que no existe.
  await expect(page.locator("main")).not.toContainText(/\b(caja|inventario|recetas|finanzas|cafeter[ií]as?)\b/i);
  // Wallet: estado honesto de cada integración.
  await expect(page.locator("#wallet")).toContainText("Apple Wallet");
  await expect(page.locator("#wallet").getByText("Próximamente", { exact: true })).toHaveCount(2);
  await expect(page.locator("#demo-interactiva")).toHaveCount(0);
  await expect(page.getByRole("list", { name: "Ejemplos de tarjetas por giro" }).locator("li")).toHaveCount(5);
  if (isMobile) await expect(page.getByRole("button", { name: "Barberías" })).toBeVisible();
  else await expect(page.locator("#aplicaciones").getByText("Barberías", { exact: true }).first()).toBeVisible();
});

test("el recorrido del sistema se fija en escritorio y respeta movimiento reducido", async ({ page, isMobile }) => {
  test.skip(isMobile, "El recorrido fijado solo aplica en escritorio");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const stage = page.locator("[data-tour-stage]");
  await stage.scrollIntoViewIfNeeded();
  await expect(stage).toHaveAttribute("data-enhanced", "true");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(stage).not.toHaveAttribute("data-enhanced", "true");
  await expect(page.locator("#sistema ol > li")).toHaveCount(6);
});

test("las tarjetas avanzan con el scroll y respetan movimiento reducido", async ({ page, isMobile }) => {
  test.skip(isMobile, "ScrollTrigger fijado solo aplica en escritorio");
  await page.goto("/");
  const section = page.locator("#aplicaciones");
  await section.scrollIntoViewIfNeeded();
  await expect(section).toHaveClass(/_animated/);
  await page.mouse.wheel(0, 1200);
  await expect(section.locator('[class*="side"] p')).not.toHaveText("Barberías");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(section).not.toHaveClass(/_animated/);
  await expect(section.getByRole("listitem")).toHaveCount(5);
});

test("SEO público: canonicals, idiomas, datos estructurados y rutas privadas no indexadas", async ({ page, request }) => {
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "index, follow");
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", "https://loyalty.iautomexa.com");
  expect(await page.locator('script[type="application/ld+json"]').textContent()).toContain('"SoftwareApplication"');
  await page.goto("/en", { waitUntil: "domcontentloaded" });
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", "https://loyalty.iautomexa.com/en");
  await page.goto("/entrar", { waitUntil: "domcontentloaded" });
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex, nofollow");
  expect((await (await request.get("/sitemap.xml")).text())).toContain("https://loyalty.iautomexa.com/en");
  expect((await (await request.get("/robots.txt")).text())).toContain("https://loyalty.iautomexa.com/sitemap.xml");
});

test("la versión en inglés cambia contenido e idioma del documento", async ({ page }) => {
  await page.goto("/en", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Give your customers a reason to return.");
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.getByRole("link", { name: /Technology by iautomexa/ }).first()).toHaveAttribute("href", "https://iautomexa.com/");
  await page.getByRole("link", { name: "Ver en español" }).click();
  await expect(page).toHaveURL("/");
});

test("la página de un negocio presenta su programa y marca la tarjeta como ejemplo", async ({ page }) => {
  await page.goto(BUSINESS_PATH);
  await expect(page).toHaveTitle(/Programa de fidelidad de /);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  // La tarjeta de ejemplo usa la regla vigente: sin base no hay regla y no se promete nada (QA-05).
  await expect(page.getByRole("figure", { name: /Tarjeta de fidelidad de ejemplo/ })).toHaveCount(supabaseConfigured ? 1 : 0);
  await expect(page.getByRole("link", { name: "Mi tarjeta", exact: true })).toHaveAttribute("href", `${BUSINESS_PATH}/tarjeta/acceso`);
  await expect(page.getByRole("link", { name: "Aviso de privacidad" })).toHaveAttribute("href", `${BUSINESS_PATH}/privacidad`);
  // Sin base conectada no se ofrece un registro que no puede funcionar.
  if (!supabaseConfigured) await expect(page.getByRole("status").filter({ hasText: "Tarjetas no disponibles." })).toBeVisible();
});

test("las páginas públicas del negocio caben a 360 y 1440 px", async ({ page, isMobile }) => {
  test.skip(isMobile, "Se prueban ambos anchos en un único contexto de escritorio");
  for (const width of [360, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    for (const path of [BUSINESS_PATH, `${BUSINESS_PATH}/tarjeta/acceso`, `${BUSINESS_PATH}/privacidad`, "/tarjeta", "/privacidad", "/entrar", "/en"]) {
      await page.goto(path);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, `${path} a ${width}px`).toBeLessThanOrEqual(0);
    }
  }
});

test("navegación por teclado: enlace para saltar al contenido", async ({ page, isMobile }) => {
  test.skip(isMobile, "Solo aplica con teclado físico");
  await page.goto("/");
  await page.keyboard.press("Tab");
  const skip = page.getByRole("link", { name: "Saltar al contenido" });
  await expect(skip).toBeFocused();
  await expect(skip).toBeVisible();
});

test("sin desbordamiento horizontal en móvil", async ({ page }) => {
  await page.goto("/");
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test("la composición se adapta de 320 px a escritorio amplio", async ({ page, isMobile }) => {
  test.skip(isMobile, "Se prueban todos los anchos en un único contexto de escritorio");
  for (const width of [320, 375, 430, 768, 1024, 1440, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, `desbordamiento a ${width}px`).toBeLessThanOrEqual(0);
  }
});

test("el menú móvil abre, navega y se cierra", async ({ page, isMobile }) => {
  test.skip(!isMobile, "Solo aplica al menú táctil");
  await page.goto("/");
  const menu = page.locator("details summary").filter({ hasText: "Menú" });
  await menu.click();
  const nav = page.getByRole("navigation", { name: "Navegación móvil" });
  await expect(nav.getByRole("link", { name: "Funciones" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Solicitar demo guiada" })).toHaveAttribute("href", "https://iautomexa.com/contacto/");
  await page.keyboard.press("Escape");
  await expect(nav).not.toBeVisible();
  await menu.click();
  await nav.getByRole("link", { name: "Funciones" }).click();
  await expect(page).toHaveURL(/#funciones$/);
  await expect(nav).not.toBeVisible();
});

test("el contenido principal permanece disponible sin JavaScript", async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  try {
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Haz que tus clientes quieran volver.");
    await expect(page.getByRole("list", { name: "Ejemplos de tarjetas por giro" }).locator("li")).toHaveCount(5);
    await expect(page.getByRole("link", { name: "Solicitar demo guiada" }).first()).toBeVisible();
    await expect(page.locator("#sistema ol > li")).toHaveCount(6);
  } finally {
    await context.close();
  }
});

test("el acceso público conserva sus opciones sin cambiar la autenticación", async ({ page }) => {
  await page.goto("/entrar");
  await expect(page.getByRole("heading", { level: 1, name: "Entra a Loyalty" })).toBeVisible();
  await expect(page.getByRole("link", { name: "iautomexa Loyalty, ir al inicio" }).first()).toHaveAttribute("href", "/");
  if (!supabaseConfigured) {
    // `getByRole("alert")` también encuentra el anunciador de rutas de Next: se filtra por texto.
    await expect(page.getByRole("alert").filter({ hasText: "Acceso no disponible." })).toContainText("todavía no está configurado");
  } else {
    await expect(page.getByRole("button", { name: "Contraseña", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Código por correo", exact: true })).toBeVisible();
  }
});

test("cabeceras de seguridad presentes", async ({ request }) => {
  const res = await request.get("/");
  const h = res.headers();
  expect(h["x-content-type-options"]).toBe("nosniff");
  expect(h["content-security-policy"]).toContain("frame-ancestors 'none'");
  // Nonce distinto por respuesta y sin 'unsafe-inline' en scripts.
  expect(h["content-security-policy"]).toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/=]+' 'strict-dynamic'/);
  const other = (await request.get("/")).headers()["content-security-policy"];
  expect(other).not.toBe(h["content-security-policy"]);
  expect(h["x-powered-by"]).toBeUndefined();
});

test("404 con estilo y regreso al inicio", async ({ page }) => {
  const res = await page.goto("/no-existe");
  expect(res?.status()).toBe(404);
  await expect(page.getByRole("link", { name: "Volver a Loyalty" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Esta ruta tomó otro camino." })).toBeVisible();
});

test("las páginas principales cargan sin violaciones de CSP", async ({ page }) => {
  const violations: string[] = [];
  page.on("console", (m) => {
    if (/Content Security Policy|Refused to (load|execute|apply)/i.test(m.text())) violations.push(m.text());
  });
  for (const path of ["/", BUSINESS_PATH, `${BUSINESS_PATH}/tarjeta/acceso`, `${BUSINESS_PATH}/privacidad`, "/tarjeta", "/entrar", "/privacidad"]) {
    await page.goto(path);
    await expect(page.locator("#contenido")).toBeVisible();
  }
  // La app hidrata: un botón interactivo responde (si los scripts se bloquearan, no lo haría).
  await page.goto("/entrar");
  if (supabaseConfigured) {
    await page.getByRole("button", { name: "Código por correo" }).click();
    await expect(page.getByLabel("Tu correo en Loyalty")).toBeVisible();
  } else {
    // Sin formulario: el anunciador de rutas lo inserta el runtime de Next en el cliente.
    await expect(page.locator("#__next-route-announcer__")).toHaveCount(1);
  }
  expect(violations).toEqual([]);
});
