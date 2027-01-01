import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import type { WalletDb } from "@/lib/wallet/db";
import { WalletSimulator, walletSimulatorEnv } from "../wallet/simulator";
import { IDS, type Json, TestDb, idemKey } from "./harness";

/** ADR-048: el servidor real de Wallet contra PostgreSQL y un Google simulado. */
vi.mock("server-only", () => ({}));
const background: Promise<unknown>[] = [];
vi.mock("next/server", () => ({ after: (f: () => Promise<unknown>) => void background.push(f()) }));

let db: TestDb;
let queue: Promise<unknown> = Promise.resolve();
/** PGlite tiene una sola conexión: las llamadas a la base hacen fila; las de Google sí se cruzan. */
function serial<T>(work: () => Promise<T>): Promise<T> {
  const run = queue.then(work);
  queue = run.catch(() => {});
  return run;
}
const call: WalletDb = (fn, args) => serial(async () => {
  const names = Object.keys(args);
  const [row] = await db.service<{ r: { ok: boolean } & Json }>(`select public.${fn}(${names.map((n, i) => `${n} => $${i + 1}`).join(", ")}) as r`, names.map((n) => args[n]));
  return row.r;
});
vi.mock("@/lib/wallet/db", () => ({ createWalletDb: () => (fn: "wallet_x", args: Record<string, unknown>) => call(fn, args) }));

const { createGoogleWalletPass, refreshWalletDesignAfterResponse, syncGoogleWallet, syncStalePasses, syncWalletAfterResponse, walletStatusForCard } = await import("@/lib/wallet/sync");
const { googleWalletConfig, saveUrl } = await import("@/lib/wallet/google");
const { POST: cron } = await import("@/app/api/wallet/sincronizar/route");

const LOGO = "https://loyalty.test/logo.png";
const cronSecret = randomUUID() + randomUUID();
let sim: WalletSimulator;
let owner: { userId: string };

beforeAll(async () => {
  db = await TestDb.create();
  owner = await db.createStaff("owner", { branchAccess: false });
});
afterAll(async () => { await db.close(); });
beforeEach(async () => {
  // Emisor nuevo en cada prueba: también comprueba que nada del anterior estorba.
  sim = await new WalletSimulator().start();
  for (const [k, v] of Object.entries({ ...walletSimulatorEnv(sim), GOOGLE_WALLET_LOGO_URL: LOGO, NEXT_PUBLIC_APP_URL: "http://localhost:3335", WALLET_CRON_SECRET: cronSecret })) vi.stubEnv(k, v);
});
afterEach(async () => {
  await Promise.all(background.splice(0));
  vi.unstubAllEnvs();
  await sim.stop();
});

const adjust = (cardId: string, n: number) => serial(() => db.rpc(owner.userId, "adjust_stamps", [cardId, n, "Prueba de Wallet", idemKey()]));
const object = (cardId: string) => serial(() => db.admin<{ id: string }>("select object_id as id from public.wallet_passes where card_id = $1", [cardId])).then(([r]) => sim.objects.get(r.id) as Json & { loyaltyPoints: { balance: { string: string } } });
const stamps = async (cardId: string) => (await object(cardId)).loyaltyPoints.balance.string;
const passRow = (cardId: string) => db.admin<Json>("select * from public.wallet_passes where card_id = $1", [cardId]).then((r) => r[0]);
/** Olvida las esperas entre reintentos. */
const forgetWaits = () => db.admin("update public.wallet_passes set retry_at = null").then(() => db.admin("update private.wallet_classes set retry_at = null"));
async function withPass(opts: { email?: string } = {}) {
  const c = await db.createCustomer(opts);
  expect(await createGoogleWalletPass(c.cardId)).toMatchObject({ ok: true });
  return c;
}

describe("crear y guardar", () => {
  test("crea clase y objeto, y el enlace firmado abre el pase", async () => {
    const c = await db.createCustomer({ email: "secreto@correo.test" });
    const r = await createGoogleWalletPass(c.cardId);
    if (!r.ok) throw new Error(r.code);
    expect(sim.openSaveLink(saveUrl(googleWalletConfig()!, r.objectId))).toMatchObject({ accountName: "Ana", state: "ACTIVE", loyaltyPoints: { balance: { string: "0 de 9" } } });
    expect([...sim.classes.keys()]).toEqual([`${sim.issuerId}.negocio-${IDS.business}`]);
    // Lo que de verdad viajó a Google: nada de contacto ni cumpleaños.
    expect(JSON.stringify(sim.log)).not.toMatch(/secreto|correo\.test|birth|phone|email/i);
    // La segunda vez no duplica nada.
    expect(await createGoogleWalletPass(c.cardId)).toEqual(r);
    expect([sim.classes.size, sim.objects.size]).toEqual([1, 1]);
  });

  test("dos clientes a la vez, los primeros del negocio: una sola clase", async () => {
    const [a, b] = [await db.createCustomer(), await db.createCustomer()];
    sim.slow = { match: /POST .*loyaltyClass/, ms: 300, times: 1 };
    expect(await Promise.all([a, b].map((c) => createGoogleWalletPass(c.cardId)))).toEqual([expect.objectContaining({ ok: true }), expect.objectContaining({ ok: true })]);
    expect(sim.writes(/POST .*loyaltyClass/)).toHaveLength(1);
  });

  test("409: el objeto ya existía en Google y se corrige", async () => {
    const c = await withPass();
    await db.admin("update public.wallet_passes set last_synced_at = null, synced_version = null where card_id = $1", [c.cardId]);
    expect(await createGoogleWalletPass(c.cardId)).toMatchObject({ ok: true });
    expect(sim.log.some((r) => r.status === 409)).toBe(true);
  });

  test("404: Google perdió la clase o el objeto y se vuelven a crear", async () => {
    const c = await withPass();
    sim.classes.clear();
    sim.objects.clear();
    await adjust(c.cardId, 2);
    await syncGoogleWallet(c.cardId);
    expect(await stamps(c.cardId)).toBe("2 de 9");
  });

  test("no se crea para una tarjeta dada de baja ni para un negocio cerrado", async () => {
    const c = await db.createCustomer();
    await db.setSubscription(IDS.business, "trial", { trial_ends_at: "now() - interval '8 days'" });
    try {
      expect(await createGoogleWalletPass(c.cardId)).toEqual({ ok: false, code: "program_closed" });
      expect(await walletStatusForCard(c.cardId, "negocio-ejemplo")).toMatchObject({ offered: false });
    } finally {
      await db.setSubscription(IDS.business);
    }
    await db.rpc(c.userId, "delete_my_customer_data", ["negocio-ejemplo", "otro"]);
    expect(await createGoogleWalletPass(c.cardId)).toEqual({ ok: false, code: "card_not_found" });
    expect(sim.objects.size).toBe(0);
  });
});

describe("orden de los envíos", () => {
  test("dos sellos a la vez: el envío lento y viejo no queda encima del nuevo", async () => {
    const c = await withPass();
    sim.slow = { match: /PATCH .*loyaltyObject/, ms: 400, times: 1 };
    await adjust(c.cardId, 1);
    const first = syncGoogleWallet(c.cardId);
    await new Promise((r) => setTimeout(r, 150));
    await adjust(c.cardId, 1);
    await Promise.all([first, syncGoogleWallet(c.cardId)]);
    expect(await stamps(c.cardId)).toBe("2 de 9");
    expect(await passRow(c.cardId)).toMatchObject({ lease_token: null, last_error: null });
  });

  test("diez avisos simultáneos terminan en el último estado, sin diez envíos", async () => {
    const c = await withPass();
    const before = sim.log.length;
    await Promise.all(Array.from({ length: 6 }, async () => { await adjust(c.cardId, 1); await syncGoogleWallet(c.cardId); }));
    expect(await stamps(c.cardId)).toBe("6 de 9");
    expect(sim.log.length - before).toBeLessThanOrEqual(6);
  });

  test("quien perdió su apartado deja el pase pendiente", async () => {
    const c = await withPass();
    await adjust(c.cardId, 1);
    const args = { p_card_id: c.cardId, p_issuer: sim.issuerId, p_create: false };
    const lost = await call("wallet_pass_begin", args);
    expect(await call("wallet_pass_begin", args)).toMatchObject({ code: "busy" });
    await db.admin("update public.wallet_passes set lease_until = now() - interval '1 second' where card_id = $1", [c.cardId]);
    await syncGoogleWallet(c.cardId);
    expect(await call("wallet_pass_finish", { p_card_id: c.cardId, p_token: lost.token, p_version: 0, p_required: 9, p_error: null, p_continue: true })).toMatchObject({ code: "lease_lost" });
    expect((await passRow(c.cardId)).resend).toBe(true);
    expect(await syncStalePasses()).toMatchObject({ ok: true, passes: 1, remaining: 0 });
  });
});

describe("cuando Google falla", () => {
  test("429 y 500 se reintentan; 400 y 403 no", async () => {
    const c = await withPass();
    for (const status of [429, 500, 503]) {
      await adjust(c.cardId, 1);
      sim.faults = [{ match: /PATCH .*loyaltyObject/, status, times: 1 }];
      const before = sim.log.length;
      await syncGoogleWallet(c.cardId);
      expect([sim.log.length - before, (await passRow(c.cardId)).last_error]).toEqual([2, null]);
    }
    for (const status of [400, 403]) {
      await adjust(c.cardId, 1);
      sim.faults = [{ match: /PATCH .*loyaltyObject/, status, times: 1 }];
      const before = sim.log.length;
      await syncGoogleWallet(c.cardId);
      expect(sim.log.length - before).toBe(1);
      expect((await passRow(c.cardId)).last_error).toBe(`Google Wallet loyaltyObject → ${status}`);
    }
  });

  test("respeta la espera que pide Google", async () => {
    const c = await withPass();
    await adjust(c.cardId, 1);
    sim.faults = [{ match: /PATCH .*loyaltyObject/, status: 429, times: 1, retryAfter: 1 }];
    const start = Date.now();
    await syncGoogleWallet(c.cardId);
    expect(Date.now() - start).toBeGreaterThanOrEqual(1000);
    expect(await stamps(c.cardId)).toBe("1 de 9");
  });

  test("token vencido o retirado: pide otro; varios envíos comparten uno", async () => {
    const cards = [await withPass(), await withPass()];
    expect(sim.tokensIssued).toBe(1);
    sim.revokeTokens();
    await adjust(cards[0].cardId, 1);
    await syncGoogleWallet(cards[0].cardId);
    expect([await stamps(cards[0].cardId), sim.tokensIssued]).toEqual(["1 de 9", 2]);
    // Dura menos que el margen de 60 s: no se reutiliza.
    sim.tokenSeconds = 30;
    sim.revokeTokens();
    await adjust(cards[1].cardId, 1);
    await syncGoogleWallet(cards[1].cardId);
    await adjust(cards[1].cardId, 1);
    await syncGoogleWallet(cards[1].cardId);
    expect([await stamps(cards[1].cardId), sim.tokensIssued]).toEqual(["2 de 9", 4]);
  });

  test("Google caído: el sello queda, nada lanza, y la tarea lo pone al día después", async () => {
    const c = await withPass();
    const port = Number(new URL(sim.origin).port);
    await sim.stop();
    expect(await adjust(c.cardId, 3)).toMatchObject({ ok: true });
    syncWalletAfterResponse(c.cardId);
    await Promise.all(background.splice(0));
    expect(await passRow(c.cardId)).toMatchObject({ attempts: 1, last_error: "Google Wallet: sin conexión", lease_token: null });
    expect(await createGoogleWalletPass(c.cardId)).toEqual({ ok: false, code: "google_unavailable" });
    // Con espera pendiente no insiste.
    expect(await syncStalePasses()).toMatchObject({ passes: 0, failed: 0 });
    await sim.start(port);
    await forgetWaits();
    expect(await syncStalePasses()).toMatchObject({ ok: true, passes: 1, remaining: 0 });
    expect(await stamps(c.cardId)).toBe("3 de 9");
  }, 40_000);

  test("un intento que nunca llegó a Google no se crea solo", async () => {
    const c = await db.createCustomer();
    sim.faults = [{ match: /POST .*loyaltyObject/, status: 403, times: 1 }];
    expect(await createGoogleWalletPass(c.cardId)).toEqual({ ok: false, code: "google_unavailable" });
    await forgetWaits();
    await syncStalePasses();
    await syncGoogleWallet(c.cardId);
    expect(sim.objects.size).toBe(0);
    expect(await walletStatusForCard(c.cardId, "negocio-ejemplo")).toMatchObject({ offered: true, hasGooglePass: false });
  });
});

describe("bajas", () => {
  test("eliminar los datos deja el pase inactivo y sin nombre, aunque el primer envío falle", async () => {
    const c = await withPass();
    expect(await object(c.cardId)).toMatchObject({ accountName: "Ana" });
    await db.rpc(c.userId, "delete_my_customer_data", ["negocio-ejemplo", "privacidad"]);
    sim.faults = [{ match: /PATCH .*loyaltyObject/, status: 403, times: 1 }];
    await syncGoogleWallet(c.cardId);
    expect(await object(c.cardId)).toMatchObject({ state: "ACTIVE" });
    await forgetWaits();
    await syncStalePasses();
    expect(await object(c.cardId)).toMatchObject({ state: "INACTIVE", accountName: "Cliente" });
    expect(JSON.stringify([...sim.objects.values()])).not.toContain("Ana");
  });

  test("desactivar y reactivar", async () => {
    const c = await withPass();
    await db.rpc(c.userId, "disable_my_customer_account", ["negocio-ejemplo", "no_uso", "Ya no vengo"]);
    await syncGoogleWallet(c.cardId);
    expect(await object(c.cardId)).toMatchObject({ state: "INACTIVE", accountName: "Cliente" });
    await db.rpc(c.userId, "reactivate_my_customer_account", ["negocio-ejemplo", "2026-12-31"]);
    await walletStatusForCard(c.cardId, "negocio-ejemplo");
    await Promise.all(background.splice(0));
    expect(await object(c.cardId)).toMatchObject({ state: "ACTIVE", accountName: "Ana" });
  });
});

describe("cambios del negocio", () => {
  const klass = () => [...sim.classes.values()][0] as Json & { textModulesData: { body: string }[]; linksModuleData: { uris: { uri: string }[] } };
  const refresh = async () => { refreshWalletDesignAfterResponse(IDS.business); await Promise.all(background.splice(0)); };

  test("marca y colores: un envío de clase y ningún objeto; sin cambios, nada", async () => {
    await withPass();
    await db.admin("update public.businesses set card_background_color = '#123456' where id = $1", [IDS.business]);
    let before = sim.log.length;
    await refresh();
    expect(sim.log.slice(before).map((r) => r.path.split("/")[3])).toEqual(["loyaltyClass"]);
    expect(klass().hexBackgroundColor).toBe("#123456");
    before = sim.log.length;
    await refresh();
    expect(sim.log).toHaveLength(before);
  });

  test("logotipo ancho y portada: se envían si el diseño los trae y se quitan de Google al borrarlos", async () => {
    await withPass();
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://storage.test");
    // Las columnas las crea la migración de diseño; aquí se comprueban con y sin ella.
    await db.admin("alter table public.businesses add column if not exists card_wide_logo_path text, add column if not exists card_cover_path text");
    const paths = (wide: string | null, cover: string | null) => db.admin("update public.businesses set card_wide_logo_path = $2, card_cover_path = $3 where id = $1", [IDS.business, wide, cover]);
    const file = `${IDS.business}/${randomUUID()}.png`;
    await paths(file, file);
    await refresh();
    const uri = `https://storage.test/storage/v1/object/public/business-logos/${file}`;
    expect(klass()).toMatchObject({ wideProgramLogo: { sourceUri: { uri } }, heroImage: { sourceUri: { uri } } });
    await paths(null, null);
    await refresh();
    expect(klass()).not.toHaveProperty("wideProgramLogo");
    expect(klass()).not.toHaveProperty("heroImage");
  });

  test("dos cambios de marca cruzados: queda el último", async () => {
    await withPass();
    sim.slow = { match: /PATCH .*loyaltyClass/, ms: 300, times: 1 };
    const paint = (color: string) => serial(() => db.admin("update public.businesses set card_background_color = $2 where id = $1", [IDS.business, color]));
    await paint("#aa0000");
    refreshWalletDesignAfterResponse(IDS.business);
    await new Promise((r) => setTimeout(r, 120));
    await paint("#00aa00");
    refreshWalletDesignAfterResponse(IDS.business);
    await Promise.all(background.splice(0));
    expect(klass().hexBackgroundColor).toBe("#00aa00");
  });

  test("regla nueva: la próxima recompensa cambia para todos con un envío; los pases solo si cambia el número", async () => {
    const [a, b] = [await withPass(), await withPass()];
    const publish = async (required: number, reward: string) => {
      const rules = { name: "Tarjeta de sellos", rewardDescription: reward, stampsRequired: required, rewardCap: { kind: "fixed", maxCents: 5000 } };
      const r = await db.rpc(owner.userId, "publish_campaign_version", [IDS.campaign, JSON.stringify(rules), "Prueba de Wallet"]);
      expect(r).toMatchObject({ ok: true });
    };
    await publish(9, "Un pan dulce");
    let before = sim.log.length;
    await refresh();
    expect(klass().textModulesData[0].body).toBe("Al juntar 9 sellos: Un pan dulce.");
    expect(sim.log.length - before).toBe(1);

    await publish(6, "Un pan dulce");
    before = sim.log.length;
    await refresh();
    expect([await stamps(a.cardId), await stamps(b.cardId)]).toEqual(["0 de 6", "0 de 6"]);
    expect(sim.log.length - before).toBe(3);
    await publish(9, "Una recompensa");
    await refresh();
  });

  test("cerrar o suspender el negocio lo detecta la tarea: el pase deja de prometer sellos y sigue activo", async () => {
    const c = await withPass();
    await db.setSubscription(IDS.business, "active", { suspended_at: "now() - interval '1 day'", current_period_end: "now() + interval '9 days'" });
    expect(await syncStalePasses()).toMatchObject({ ok: true, classes: 1 });
    expect(klass().textModulesData[0].body).toMatch(/no está sumando sellos/);
    expect(await object(c.cardId)).toMatchObject({ state: "ACTIVE" });
    await db.setSubscription(IDS.business);
    expect(await syncStalePasses()).toMatchObject({ classes: 1 });
    expect(klass().textModulesData[0].body).toMatch(/Al juntar/);
  });

  test("cambiar el enlace conserva clase y pases, y corrige la dirección", async () => {
    await withPass();
    const id = klass().id;
    await db.admin("update public.businesses set slug = 'enlace-nuevo' where id = $1", [IDS.business]);
    try {
      await syncStalePasses();
      expect([...sim.classes.keys()]).toEqual([id]);
      expect(klass().linksModuleData.uris[0].uri).toBe("http://localhost:3335/c/enlace-nuevo/tarjeta");
    } finally {
      await db.admin("update public.businesses set slug = 'negocio-ejemplo' where id = $1", [IDS.business]);
    }
  });

  test("un pase creado por la versión anterior de la app conserva su clase", async () => {
    const c = await db.createCustomer();
    const [{ serial: s }] = await db.admin<{ serial: string }>("select public_serial as serial from public.loyalty_cards where id = $1", [c.cardId]);
    await db.service("select public.wallet_register_pass($1, 'google', $2)", [c.cardId, `${sim.issuerId}.tarjeta-${s}`]);
    await db.service("select public.wallet_mark_synced($1, 'google', 0, null)", [c.cardId]);
    await syncStalePasses();
    expect((await object(c.cardId)).classId).toBe(`${sim.issuerId}.negocio-ejemplo-fidelidad`);
  });
});

describe("tarea programada", () => {
  const run = (auth?: string) => cron(new Request("http://app/api/wallet/sincronizar", { method: "POST", headers: auth ? { authorization: auth } : {} }));

  test("solo con su propio secreto", async () => {
    vi.stubEnv("BILLING_CRON_SECRET", "b".repeat(40));
    for (const auth of [undefined, "Bearer x", `Basic ${cronSecret}`, `Bearer ${"b".repeat(40)}`]) expect((await run(auth)).status).toBe(401);
    expect((await run(`Bearer ${cronSecret}`)).status).toBe(200);
    vi.stubEnv("WALLET_CRON_SECRET", "");
    expect((await run("Bearer ")).status).toBe(503);
  });

  test("con Google rechazando todo se detiene a los tres fallos y avisa", async () => {
    const cards = [];
    for (let i = 0; i < 5; i++) cards.push(await withPass());
    for (const c of cards) await adjust(c.cardId, 1);
    sim.faults = [{ match: /PATCH/, status: 403, times: 99 }];
    const r = await run(`Bearer ${cronSecret}`);
    expect([r.status, await r.json()]).toEqual([500, { ok: false, classes: 0, passes: 0, failed: 3, remaining: 5 }]);
  });
});

describe("permisos y migración", () => {
  test("nadie más que el servidor ejecuta o lee nada de Wallet", async () => {
    const c = await db.createCustomer();
    const people = [null, c.userId, owner.userId, (await db.createStaff("barista")).userId, (await db.createStaff("owner", { branchAccess: false, mfa: false })).userId];
    const calls = ["wallet_class_begin(null, null, null)", "wallet_class_finish(null, null, null, null, null)", `wallet_pass_begin('${c.cardId}', 'x', true)`,
      "wallet_pass_finish(null, null, null, null, null)", "wallet_due('x', 'x')", `wallet_pass_status('${c.cardId}', 'x')`];
    for (const who of people) {
      for (const fn of calls) await expect(db.as(who, `select public.${fn}`)).rejects.toThrow(/permission denied/);
      for (const table of ["public.wallet_passes", "private.wallet_classes"]) await expect(db.as(who, `select * from ${table}`)).rejects.toThrow(/permission denied/);
    }
    const open = await db.admin(`select p.proname from pg_proc p where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace) and p.proname like 'wallet\\_%'
      and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute') or (p.prosecdef and not coalesce(p.proconfig::text like '%search_path=%', false)))`);
    expect(open).toEqual([]);
  });

  test("valores inválidos", async () => {
    const c = await db.createCustomer();
    for (const issuer of [null, "", "a.b", "a b"]) expect(await call("wallet_pass_begin", { p_card_id: c.cardId, p_issuer: issuer, p_create: true })).toMatchObject({ code: "invalid_request" });
    expect(await call("wallet_pass_begin", { p_card_id: randomUUID(), p_issuer: "1", p_create: true })).toMatchObject({ code: "card_not_found" });
    expect(await call("wallet_class_begin", { p_business_id: randomUUID(), p_issuer: "1", p_render: "x", p_force: false })).toMatchObject({ code: "no_class" });
  });

  test("los pases anteriores a la migración conservan su clase", async () => {
    const old = await TestDb.create({ stopBefore: "20270109100000" });
    try {
      const [b] = await old.admin<{ id: string }>("insert into public.businesses (slug, name) values ('viejo', 'Viejo') returning id");
      const [cu] = await old.admin<{ id: string }>("insert into public.customers (business_id, display_name, privacy_version, privacy_accepted_at, contact_channel, contact_email, verified_at) values ($1, 'Ana', '2026-12-31', now(), 'email', 'a@b.test', now()) returning id", [b.id]);
      const [card] = await old.admin<{ id: string }>("insert into public.loyalty_cards (business_id, customer_id) values ($1, $2) returning id", [b.id, cu.id]);
      await old.admin("insert into public.wallet_passes (card_id, platform, business_id, object_id, synced_version, last_synced_at) values ($1, 'google', $2, '3388.tarjeta-x', 0, now())", [card.id, b.id]);
      await old.applyMigration("20270109100000_wallet_negocio.sql");
      expect(await old.admin("select class_id from private.wallet_classes")).toEqual([{ class_id: "3388.viejo-fidelidad" }]);
      const [{ r }] = await old.service<{ r: Json }>("select public.wallet_due('3388', 'x') as r");
      expect(r).toMatchObject({ classes: [b.id], passes: [card.id] });
    } finally {
      await old.close();
    }
  });
});
