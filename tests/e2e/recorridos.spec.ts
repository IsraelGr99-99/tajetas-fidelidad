import { test } from "@playwright/test";
import sharp from "sharp";
import {
  LOCAL_DATABASE_REASON, activateSecondFactor, addCustomer, addStaff, apiSession, createAccount, createBusiness, emailedCode, expect, fakeCamera,
  holdNextAction, interactive, localDatabase, newDevice, nextCustomer, openSignups, scan, signInByEmail, sql, uniqueId,
} from "./base-local";

/**
 * Recorridos críticos contra una base real (ADR-051). Cada prueba crea sus cuentas y negocios,
 * así que pueden correr a la vez, en los dos tamaños de pantalla y repetirse sobre la misma base.
 */
test.skip(!localDatabase, LOCAL_DATABASE_REASON);
// Varias pantallas, correos y sesiones por prueba.
test.slow();

test("el dueño se registra, activa su segundo paso y deja listos su programa y su tarjeta", async ({ browser, contextOptions, baseURL }) => {
  openSignups();
  const id = uniqueId();
  const email = `dueno-${id}@prueba.test`;
  const slug = `cafe-${id}`;
  const page = await newDevice(browser, { ...contextOptions, baseURL });

  await test.step("correo y segundo paso", async () => {
    await page.goto("/registro");
    await (await interactive(page.getByLabel("Correo"))).fill(email);
    await page.getByRole("button", { name: "Enviarme el código" }).click();
    await page.getByLabel("Código de verificación").fill(await emailedCode(email));
    await page.getByRole("button", { name: "Continuar" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Protege tu cuenta" })).toBeVisible();
    await activateSecondFactor(page);
  });

  await test.step("alta del negocio", async () => {
    await page.getByLabel("Tu nombre").fill("Lucía");
    await page.getByLabel("Nombre del negocio").fill(`Café ${id}`);
    await expect(page.getByLabel("Enlace", { exact: true })).toHaveValue(slug);
    await page.getByLabel("Recompensa").fill("Un café de la casa");
    await page.getByRole("checkbox", { name: /Leí y acepto/ }).check();
    await page.getByRole("button", { name: "Crear mi negocio" }).click();
    await expect(page).toHaveURL(/\/inicio/);
  });

  await test.step("diseño con logotipo", async () => {
    await page.goto("/negocio/programa");
    await (await interactive(page.getByRole("button", { name: "Vino" }))).click();
    const logo = await sharp({ create: { width: 400, height: 400, channels: 3, background: "#a8174a" } }).png().toBuffer();
    await page.locator('input[type="file"][name="logo"]').setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: logo });
    await expect(page.getByText("Así quedará.")).toBeVisible();
    await page.getByRole("button", { name: "Guardar diseño" }).click();
    await expect(page.getByText("Diseño guardado.")).toBeVisible();
  });

  await test.step("regla del programa", async () => {
    await page.getByLabel("Sellos necesarios").fill("6");
    await page.getByLabel("Qué compras suman sello").fill("Cualquier bebida.");
    await page.getByRole("button", { name: "Publicar mi programa" }).click();
    await expect(page.getByText("Regla publicada.")).toBeVisible();
  });

  await test.step("todo quedó guardado", async () => {
    await page.reload();
    await expect(page.getByRole("button", { name: "Vino" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByLabel("Sellos necesarios")).toHaveValue("6");
  });

  await test.step("datos de privacidad y registro de clientes", async () => {
    await page.goto("/negocio/marca");
    await (await interactive(page.getByLabel("Responsable (nombre o razón social)"))).fill("Lucía Prueba");
    await page.getByLabel("Domicilio").fill("Calle Uno 1, Puebla");
    await page.getByLabel("Correo para asuntos de privacidad").fill(email);
    await page.getByRole("button", { name: "Guardar cambios" }).click();
    await page.getByRole("button", { name: "Abrir registro", exact: true }).click();
    await page.getByRole("checkbox", { name: /un abogado revisó/ }).check();
    await page.getByRole("button", { name: "Sí, abrir registro" }).click();
    await expect(page.getByRole("heading", { name: "Registro de clientes: abierto" })).toBeVisible();
  });

  await test.step("lo que ve un cliente", async () => {
    const visitor = await newDevice(browser, { ...contextOptions, baseURL });
    await visitor.goto(`/c/${slug}`);
    await expect(visitor.locator("main")).toContainText("Un café de la casa");
    await expect(visitor.locator("main")).toContainText("6 sellos");
    // El logotipo rehecho por el servidor se descarga de Storage.
    const source = await visitor.locator('img[src*="business-logos"]').first().getAttribute("src");
    expect((await visitor.request.get(source!)).status()).toBe(200);
  });
});

test("el cliente saca su tarjeta, el personal le suma sellos y le entrega su recompensa", async ({ browser, contextOptions, baseURL }) => {
  const business = createBusiness();
  const barista = await addStaff(business, "barista");
  const email = `clienta-${uniqueId()}@prueba.test`;
  const customer = await newDevice(browser, { ...contextOptions, baseURL });
  const staff = await newDevice(browser, { ...contextOptions, baseURL });
  const balance = () => sql(`
    select l.stamps_balance || ' sellos, ' || l.rewards_balance || ' recompensas, ' || string_agg(e.event_type::text, ' ' order by e.event_type::text)
    from public.loyalty_cards l join public.ledger_events e on e.card_id = l.id where l.business_id = '${business.id}' group by l.id`);

  await test.step("la clienta crea su tarjeta", async () => {
    await customer.goto(`/c/${business.slug}/tarjeta/acceso`);
    await (await interactive(customer.getByLabel("Tu correo"))).fill(email);
    await customer.getByRole("button", { name: "Enviarme el código" }).click();
    await customer.getByLabel("Código de verificación").fill(await emailedCode(email));
    await customer.getByRole("button", { name: "Verificar código" }).click();
    await customer.getByLabel(/¿Cómo te llamamos\?/).fill("Ana");
    await customer.getByRole("checkbox", { name: /Leí y acepto el aviso de privacidad/ }).check();
    await customer.getByRole("button", { name: "Crear mi tarjeta" }).click();
    await expect(customer.getByRole("heading", { level: 1, name: "Hola, Ana" })).toBeVisible();
  });

  await test.step("el personal entra a la barra", async () => {
    await fakeCamera(staff);
    await signInByEmail(staff, barista.email, "/barra");
    await expect(staff.getByRole("heading", { level: 1, name: "Fidelidad" })).toBeVisible();
  });

  await test.step("primer sello", async () => {
    await scan(staff, customer, "Código QR de tu tarjeta");
    await expect(staff.getByRole("heading", { name: "Confirma los sellos" })).toBeVisible();
    await staff.getByRole("button", { name: "Sumar 1 sello" }).click();
    await expect(staff.getByText("Sello registrado")).toBeVisible();
    await expect(customer.getByText("¡Sello registrado!")).toBeVisible();
  });

  await test.step("segundo sello: completa la tarjeta", async () => {
    await customer.getByRole("button", { name: "Listo" }).click();
    await nextCustomer(staff);
    await scan(staff, customer, "Código QR de tu tarjeta");
    await staff.getByRole("button", { name: "Sumar 1 sello" }).click();
    await expect(staff.getByText("¡Completó su tarjeta!")).toBeVisible();
    await expect(customer.getByText("¡Completaste tu tarjeta!")).toBeVisible();
  });

  await test.step("canje", async () => {
    // «Listo» pide otro código de visita; su respuesta llega cuando la clienta ya abrió el canje y no debe cerrarlo.
    const late = await holdNextAction(customer);
    await customer.getByRole("button", { name: "Listo" }).click();
    await customer.getByRole("button", { name: "Canjear mi recompensa" }).click();
    await late.release();
    await customer.getByRole("button", { name: "Sí, canjear" }).click();
    await nextCustomer(staff);
    await scan(staff, customer, "Código QR de canje");
    await expect(staff.getByRole("heading", { name: "Entrega la recompensa" })).toBeVisible();
    await staff.getByRole("button", { name: "Entregar recompensa" }).click();
    await expect(staff.getByText("Canje registrado")).toBeVisible();
    await expect(customer.getByText("¡Disfruta tu recompensa!")).toBeVisible();
  });

  expect(balance()).toBe("0 sellos, 0 recompensas, earn earn redeem reward_issued");
});

test("un dueño no ve ni toca lo de otro negocio, ni llamando directo a la API", async () => {
  const [own, other] = [createBusiness(), createBusiness()];
  await addStaff(other, "owner");
  await addCustomer(own, "Propia");
  const foreignCustomer = await addCustomer(other, "Ajena");
  const api = await apiSession(await addStaff(own, "owner"), { secondFactor: true });
  const rules = { name: "Cambiada", rewardDescription: "Otra cosa", stampsRequired: 3, stampsPerPurchase: 1, stampConditions: "Todo.", rewardConditions: null, minSecondsBetweenEarns: 0, maxEarnsPerDay: 5 };

  for (const table of ["customers", "loyalty_cards", "staff_members"]) {
    const rows = async (businessId: string) => {
      const { data, error } = await api.from(table).select("id").eq("business_id", businessId);
      expect(error, table).toBeNull();
      return data!.length;
    };
    // Lo propio sí se ve: si no, el cero de lo ajeno no probaría nada.
    expect(await rows(own.id), table).toBe(1);
    expect(await rows(other.id), table).toBe(0);
  }

  const calls = (target: typeof own, name: string) => [
    api.rpc("admin_find_customers", { p_business_id: target.id, p_query: name }),
    api.rpc("publish_campaign_version", { p_campaign_id: target.campaignId, p_rules: rules, p_reason: "Cambio de prueba" }),
    api.rpc("set_customer_enrollment", { p_business_id: target.id, p_open: false }),
  ];
  for (const { data } of await Promise.all(calls(own, "Propia"))) expect(data).toMatchObject({ ok: true });
  for (const { data } of await Promise.all(calls(other, "Ajena"))) {
    expect(data).toMatchObject({ ok: false });
    expect(JSON.stringify(data)).not.toContain("Ajena");
  }
  await api.from("customers").update({ display_name: "Tocada" }).eq("id", foreignCustomer);
  await api.from("businesses").update({ name: "Tocado" }).eq("id", other.id);

  expect(sql(`
    select b.name || '|' || b.customer_enrollment_open || '|' || c.display_name || '|' || (select count(*) from public.campaign_versions v where v.business_id = b.id)
    from public.businesses b join public.customers c on c.business_id = b.id where b.id = '${other.id}'`)).toBe(`${other.name}|true|Ajena|1`);
  expect((await api.rpc("platform_home")).data).toMatchObject({ ok: false });
});

test("el personal opera la barra, pero no entra a lo del dueño ni al panel de plataforma", async ({ browser, contextOptions, baseURL }) => {
  const business = createBusiness();
  const barista = await addStaff(business, "barista");
  await addCustomer(business, "Clienta");
  const page = await newDevice(browser, { ...contextOptions, baseURL });
  await signInByEmail(page, barista.email);

  expect((await page.goto("/barra"))?.status()).toBe(200);
  await expect(page.getByRole("heading", { level: 1, name: "Fidelidad" })).toBeVisible();
  for (const path of ["/negocio", "/negocio/programa", "/negocio/clientes", "/negocio/equipo", "/negocio/marca", "/negocio/suscripcion"]) {
    await page.goto(path);
    await expect(page, path).toHaveURL(/\/sin-acceso$/);
  }
  for (const path of ["/plataforma", "/plataforma/negocios", "/plataforma/bitacora"]) {
    expect((await page.goto(path))?.status(), path).toBe(404);
    await expect(page.getByText("Loyalty · Plataforma")).toHaveCount(0);
  }

  const api = await apiSession(barista);
  expect((await api.rpc("admin_find_customers", { p_business_id: business.id, p_query: "Clienta" })).data).toMatchObject({ ok: false, code: "forbidden" });
  expect((await api.from("customers").select("id").eq("business_id", business.id)).data).toEqual([]);
  expect((await api.rpc("platform_home")).data).toMatchObject({ ok: false });
});

test("el administrador de plataforma entra a su panel solo después de su segundo paso", async ({ browser, contextOptions, baseURL }) => {
  const business = createBusiness();
  await addCustomer(business, "Reservada");
  const admin = await createAccount("plataforma");
  sql(`insert into private.platform_admins (user_id) values ('${admin.id}')`);
  const page = await newDevice(browser, { ...contextOptions, baseURL });

  await signInByEmail(page, admin.email, "/plataforma");
  await expect(page).toHaveURL(/\/plataforma\/verificacion/);
  await expect(page.getByRole("heading", { level: 1, name: "Activa la verificación en dos pasos" })).toBeVisible();
  await activateSecondFactor(page);

  await expect(page.getByRole("heading", { level: 1, name: "Inicio" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Necesitan tu atención" })).toBeVisible();
  await page.goto(`/plataforma/negocios?q=${business.slug}`);
  await expect(page.getByRole("heading", { name: /^1 negocio/ })).toBeVisible();
  await page.getByRole("link", { name: business.name }).click();
  await expect(page.getByRole("heading", { level: 1, name: business.name })).toBeVisible();
  // Conteos sí; datos de los clientes, nunca.
  await expect(page.getByText("Reservada")).toHaveCount(0);
});
