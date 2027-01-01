import { execFileSync } from "node:child_process";
import { createHmac, randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { expect as baseExpect, type Browser, type BrowserContextOptions, type Locator, type Page } from "@playwright/test";

/**
 * Ayudas para los recorridos contra un Supabase local y desechable (docs/ci.md).
 *
 * Crean cuentas y negocios y abren el registro, así que no basta con tener Supabase configurado:
 * se exige además el contenedor de su base y que todas las direcciones sean de este equipo.
 * Con el `.env.local` de un proyecto en la nube nunca se activan.
 */
const env = process.env;
const isLocal = (url: string | undefined) => Boolean(url && ["127.0.0.1", "localhost"].includes(new URL(url).hostname));

export const localDatabase = Boolean(
  env.E2E_DB_CONTAINER && isLocal(env.E2E_MAILPIT_URL) && isLocal(env.NEXT_PUBLIC_SUPABASE_URL)
    && env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY && env.SUPABASE_SECRET_KEY,
);
// Quien define el contenedor quiere estos recorridos: que falte algo es un error, no un motivo para omitirlos.
if (env.E2E_DB_CONTAINER && !localDatabase) throw new Error("E2E_DB_CONTAINER está definido, pero falta otra variable o alguna dirección no es local.");

export const LOCAL_DATABASE_REASON = "Requiere Supabase local desechable (scripts/ci-supabase.mjs)";

/** Cada paso pasa por Auth, la base y a veces el sondeo de la tarjeta: más margen que los 5 s de costumbre. */
export const expect = baseExpect.configure({ timeout: 20_000 });

/** Identificador corto y único: cada prueba usa solo sus propios datos. */
export const uniqueId = () => randomUUID().slice(0, 8);

// --- Base -------------------------------------------------------------

/** SQL como superusuario, para preparar datos y comprobar resultados. Nunca sustituye a la acción que se prueba. */
export function sql(query: string): string {
  if (!localDatabase) throw new Error(LOCAL_DATABASE_REASON);
  return execFileSync("docker", ["exec", "-i", env.E2E_DB_CONTAINER!, "psql", "-U", "postgres", "-qAt", "-v", "ON_ERROR_STOP=1"], { input: query, encoding: "utf8" }).trim();
}

/** El registro de negocios nace cerrado. Solo se abre, nunca se cierra: otras pruebas corren a la vez. */
export const openSignups = () => void sql("update private.platform_settings set signups_open = true where not signups_open");

const client = (key: string) => createClient(env.NEXT_PUBLIC_SUPABASE_URL!, key, { auth: { persistSession: false, autoRefreshToken: false } });

export type Account = { id: string; email: string; password: string };

/** Cuenta con el correo ya confirmado. */
export async function createAccount(label: string): Promise<Account> {
  const email = `${label}-${uniqueId()}@prueba.test`;
  const password = `Aa1-${randomUUID()}`;
  const { data, error } = await client(env.SUPABASE_SECRET_KEY!).auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  return { id: data.user.id, email, password };
}

export type Business = { id: string; slug: string; name: string; branchId: string; campaignId: string };

/** Negocio listo para operar: registro de clientes abierto, 2 sellos por recompensa y sin espera entre visitas. */
export function createBusiness(): Business {
  const id = uniqueId();
  const slug = `e2e-${id}`;
  const name = `Negocio ${id}`;
  const [businessId, branchId, campaignId] = [randomUUID(), randomUUID(), randomUUID()];
  sql(`
    begin;
    insert into public.businesses (id, slug, name, customer_enrollment_open) values ('${businessId}', '${slug}', '${name}', true);
    insert into public.branches (id, business_id, slug, name) values ('${branchId}', '${businessId}', 'principal', 'Centro');
    insert into public.campaigns (id, business_id, name) values ('${campaignId}', '${businessId}', 'Programa');
    insert into public.campaign_versions (campaign_id, business_id, version, name, reward_description, stamp_conditions, stamps_required, min_seconds_between_earns, max_earns_per_day, change_reason)
      values ('${campaignId}', '${businessId}', 1, 'Programa', 'Un café gratis', 'Cualquier compra.', 2, 0, 20, 'Prueba');
    insert into private.subscriptions (business_id, status) values ('${businessId}', 'courtesy');
    commit;`);
  return { id: businessId, slug, name, branchId, campaignId };
}

export async function addStaff(business: Business, role: "owner" | "barista"): Promise<Account> {
  const account = await createAccount(role);
  const staffId = randomUUID();
  sql(`insert into public.staff_members (id, business_id, user_id, role, display_name) values ('${staffId}', '${business.id}', '${account.id}', '${role}', 'Persona de prueba');`);
  if (role === "barista") sql(`insert into public.staff_branch_access (staff_member_id, branch_id, business_id) values ('${staffId}', '${business.branchId}', '${business.id}');`);
  return account;
}

/** Cliente con tarjeta, sin pasar por la app. Devuelve el identificador del cliente. */
export async function addCustomer(business: Business, name: string): Promise<string> {
  const account = await createAccount("cliente");
  const customerId = randomUUID();
  sql(`
    insert into public.customers (id, business_id, auth_user_id, contact_channel, contact_email, display_name, verified_at, privacy_version, privacy_accepted_at)
      values ('${customerId}', '${business.id}', '${account.id}', 'email', '${account.email}', '${name}', now(), '2026-12-22', now());
    insert into public.loyalty_cards (business_id, customer_id) values ('${business.id}', '${customerId}');`);
  return customerId;
}

/** Sesión directa contra la API, como la tendría quien se salta la app. Con `secondFactor` llega a `aal2`. */
export async function apiSession(account: Account, { secondFactor = false } = {}): Promise<SupabaseClient> {
  const api = client(env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!);
  const signIn = await api.auth.signInWithPassword({ email: account.email, password: account.password });
  if (signIn.error) throw signIn.error;
  if (secondFactor) {
    const enrolled = await api.auth.mfa.enroll({ factorType: "totp" });
    if (enrolled.error) throw enrolled.error;
    const verified = await api.auth.mfa.challengeAndVerify({ factorId: enrolled.data.id, code: totp(enrolled.data.totp.secret) });
    if (verified.error) throw verified.error;
  }
  return api;
}

// --- Códigos ----------------------------------------------------------

/** Código del último correo recibido en Mailpit. Cada prueba usa direcciones nuevas: no hay correos anteriores. */
export async function emailedCode(email: string): Promise<string> {
  const mailpit = env.E2E_MAILPIT_URL!;
  let code = "";
  await expect.poll(async () => {
    const found = await (await fetch(`${mailpit}/api/v1/search?query=${encodeURIComponent(`to:"${email}"`)}`)).json() as { messages: { ID: string }[] };
    if (!found.messages.length) return "";
    const message = await (await fetch(`${mailpit}/api/v1/message/${found.messages[0].ID}`)).json() as { Text: string; HTML: string };
    return code = (message.Text || message.HTML).match(/\b\d{8}\b/)?.[0] ?? "";
  }, { message: `código enviado a ${email}` }).not.toBe("");
  return code;
}

/** Código de 6 dígitos de una app de autenticación (RFC 6238: SHA-1, 30 segundos). */
export function totp(secret: string): string {
  const bits = [...secret.replace(/=+$/, "")].map((c) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c).toString(2).padStart(5, "0")).join("");
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((byte) => parseInt(byte, 2)));
  const counter = Buffer.alloc(8);
  counter.writeUInt32BE(Math.floor(Date.now() / 30_000), 4);
  const hash = createHmac("sha1", key).update(counter).digest();
  return String((hash.readUInt32BE(hash[19] & 15) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

// --- Navegador --------------------------------------------------------

let devices = 0;

/** Un teléfono o computadora aparte: sesión propia y dirección IP propia, para no compartir los límites por dispositivo. */
export async function newDevice(browser: Browser, options: BrowserContextOptions & { baseURL?: string }): Promise<Page> {
  const context = await browser.newContext(options);
  const ip = `10.${process.pid % 250}.${Math.floor(Math.random() * 250)}.${++devices % 250}`;
  // Solo hacia la app: Supabase rechazaría la cabecera por CORS.
  await context.route((url) => url.origin === new URL(options.baseURL!).origin, (route) => route.continue({ headers: { ...route.request().headers(), "x-vercel-forwarded-for": ip } }));
  return context.newPage();
}

/** Espera a que React atienda el elemento: lo que se escribe o toca antes se pierde. */
export async function interactive(target: Locator): Promise<Locator> {
  await expect.poll(() => target.evaluate((element) => Object.keys(element).some((key) => key.startsWith("__reactProps"))), { message: "página lista para usarse" }).toBe(true);
  return target;
}

/** Retiene la respuesta de la siguiente acción del servidor. `release` la entrega y espera a que la página la dibuje. */
export async function holdNextAction(page: Page) {
  let open = () => {};
  const gate = new Promise<void>((resolve) => { open = resolve; });
  const delivered = page.waitForResponse((response) => response.request().method() === "POST" && "next-action" in response.request().headers());
  await page.route((url) => url.pathname === new URL(page.url()).pathname, async (route) => {
    const response = await route.fetch();
    await gate;
    await route.fulfill({ response });
  }, { times: 1 });
  return {
    release: async () => {
      open();
      await (await delivered).finished();
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    },
  };
}

/** Inscribe el segundo paso con la clave que muestra la pantalla. */
export async function activateSecondFactor(page: Page) {
  await page.getByRole("button", { name: "Activar verificación en dos pasos" }).click();
  const secret = await page.locator("p.dato").innerText();
  await page.getByLabel(/Escribe el código de 6 dígitos/).fill(totp(secret.trim()));
  await page.getByRole("button", { name: "Confirmar y activar" }).click();
}

/** Entra a la consola con el código que llega por correo. */
export async function signInByEmail(page: Page, email: string, next = "") {
  await page.goto(`/entrar${next ? `?siguiente=${encodeURIComponent(next)}` : ""}`);
  await (await interactive(page.getByLabel("Tu correo en Loyalty"))).fill(email);
  await page.getByRole("button", { name: "Enviarme el código" }).click();
  await page.getByLabel("Código de verificación").fill(await emailedCode(email));
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page).not.toHaveURL(/\/entrar/);
}

/** Cámara del personal: entrega como video la última imagen que dejó `scan`. */
export const fakeCamera = (page: Page) => page.addInitScript(() => {
  navigator.mediaDevices.getUserMedia = async () => {
    const image = new Image();
    image.src = (window as unknown as { qrShown: string }).qrShown;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 640;
    const context = canvas.getContext("2d")!;
    const draw = () => {
      context.fillStyle = "#fff";
      context.fillRect(0, 0, 640, 640);
      context.drawImage(image, 60, 60, 520, 520);
    };
    draw();
    setInterval(draw, 50);
    return canvas.captureStream(20);
  };
});

/** Vuelve a la cámara sin esperar los 8 segundos del regreso automático; si ya volvió sola, no hay nada que tocar. */
export const nextCustomer = (staff: Page) => staff.getByRole("button", { name: /Siguiente cliente/ }).click({ timeout: 2_000 }).catch(() => {});

/** El personal apunta su cámara al código que el cliente tiene en pantalla. */
export async function scan(staff: Page, customer: Page, code: "Código QR de tu tarjeta" | "Código QR de canje") {
  const png = await customer.getByRole("img", { name: code }).screenshot();
  await staff.evaluate((image) => { (window as unknown as { qrShown: string }).qrShown = image; }, `data:image/png;base64,${png.toString("base64")}`);
  await (await interactive(staff.getByRole("button", { name: "Encender cámara" }))).click();
}
