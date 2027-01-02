import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { passToken } from "@/lib/wallet/apple-pass";
import type { WalletDb } from "@/lib/wallet/db";
import { AppleSimulator, PASS_TYPE_ID, Phone, type Send } from "../apple/simulator";
import { WalletSimulator, walletSimulatorEnv } from "../wallet/simulator";
import { IDS, type Json, TestDb, idemKey } from "./harness";

/** ADR-053: las rutas reales contra PostgreSQL, un APNs simulado (HTTP/2 con certificado de cliente) y un iPhone simulado. */
vi.mock("server-only", () => ({}));
const background: Promise<unknown>[] = [];
vi.mock("next/server", async (original) => ({ ...(await original<object>()), after: (f: () => Promise<unknown>) => void background.push(f()) }));

let db: TestDb;
let queue: Promise<unknown> = Promise.resolve();
/** PGlite tiene una sola conexión: las llamadas a la base hacen fila; las de red sí se cruzan. */
function serial<T>(work: () => Promise<T>): Promise<T> {
  const run = queue.then(work);
  queue = run.catch(() => {});
  return run;
}
let dbDown = false;
/** Detiene una función antes de llegar a la base, para cruzar descargas. */
let hold: ((fn: string) => Promise<void>) | null = null;
const call: WalletDb = async (fn, args) => {
  await hold?.(fn);
  return run(fn, args);
};
const run: WalletDb = (fn, args) => serial(async () => {
  if (dbDown) throw new Error("db_unavailable");
  const names = Object.keys(args);
  const values = names.map((n) => (args[n] !== null && typeof args[n] === "object" ? JSON.stringify(args[n]) : args[n]));
  const [row] = await db.service<{ r: { ok: boolean } & Json }>(`select public.${fn}(${names.map((n, i) => `${n} => $${i + 1}`).join(", ")}) as r`, values);
  return row.r;
});
vi.mock("@/lib/wallet/db", () => ({ createWalletDb: () => (fn: "wallet_x", args: Record<string, unknown>) => call(fn, args) }));

const { appleStatusForCard, appleWalletConfig, issueApplePass, pushAppleCard, pushAppleDue } = await import("@/lib/wallet/apple");
const { refreshWalletDesignAfterResponse, syncStalePasses, syncWalletAfterResponse } = await import("@/lib/wallet/sync");
const { POST: cron } = await import("@/app/api/wallet/sincronizar/route");
const registration = await import("@/app/api/wallet/apple/v1/devices/[device]/registrations/[passType]/[serial]/route");
const updates = await import("@/app/api/wallet/apple/v1/devices/[device]/registrations/[passType]/route");
const passes = await import("@/app/api/wallet/apple/v1/passes/[passType]/[serial]/route");
const log = await import("@/app/api/wallet/apple/v1/log/route");

const ORIGIN = "http://localhost:3350";
/** El enrutador de Next, en chico: mismas rutas y mismos manejadores. */
const send: Send = async (url, init = {}) => {
  const request = new Request(url, init);
  const parts = new URL(url).pathname.replace("/api/wallet/apple/v1/", "").split("/").map(decodeURIComponent);
  const on = <T,>(params: T) => ({ params: Promise.resolve(params) });
  if (parts[0] === "log") return log.POST(request);
  if (parts[0] === "passes") return passes.GET(request, on({ passType: parts[1], serial: parts[2] }));
  const [, device, , passType, passSerial] = parts;
  if (!passSerial) return updates.GET(request, on({ device, passType }));
  return registration[init.method as "POST" | "DELETE"](request, on({ device, passType, serial: passSerial }));
};

const cronSecret = randomUUID() + randomUUID();
let sim: AppleSimulator;
let owner: { userId: string };
beforeAll(async () => {
  db = await TestDb.create();
  owner = await db.createStaff("owner", { branchAccess: false });
  sim = await new AppleSimulator().init();
});
afterAll(async () => { await db.close(); });
beforeEach(async () => {
  Object.assign(sim, { answer: () => null, lose: false, delayMs: 0 });
  sim.phones.clear();
  sim.pushes.length = 0;
  await db.admin("delete from private.wallet_apple_devices");
  await db.admin("delete from private.rate_limit_hits");
  await sim.start();
  for (const [k, v] of Object.entries({ ...sim.env(), NEXT_PUBLIC_APP_URL: ORIGIN, WALLET_CRON_SECRET: cronSecret, GOOGLE_WALLET_ISSUER_ID: "", GOOGLE_WALLET_SIMULATOR_URL: "" })) vi.stubEnv(k, v);
});
/** Espera lo que quedó en segundo plano y a los teléfonos que avisó. */
async function settle() {
  while (background.length) await Promise.all(background.splice(0));
  await sim.settled();
  if (background.length) await settle();
}
afterEach(async () => {
  dbDown = false;
  await settle();
  vi.unstubAllEnvs();
  await sim.stop();
});

async function adjust(cardId: string, n: number) {
  const r = await serial(() => db.rpc(owner.userId, "adjust_stamps", [cardId, n, "Prueba de Apple", idemKey()]));
  expect(r).toMatchObject({ ok: true });
  return r;
}
const registrations = (cardId: string) => db.admin<Json>("select * from private.wallet_apple_registrations where card_id = $1", [cardId]);
const forgetWaits = () => db.admin("update private.wallet_apple_registrations set retry_at = null where pushed_seq is null or retry_at is not null").then(() => db.admin("update private.wallet_apple_registrations set retry_at = now() - interval '1 second'"));
async function download(cardId: string): Promise<Uint8Array> {
  const r = await issueApplePass(cardId);
  if (!r.ok) throw new Error(r.code);
  return new Uint8Array(await r.response.arrayBuffer());
}
async function withPhone(opts: { email?: string } = {}) {
  const c = await db.createCustomer(opts);
  const phone = new Phone(send);
  sim.phones.set(phone.pushToken, phone);
  expect(await phone.add(await download(c.cardId))).toBe(201);
  await settle();
  const [passSerial] = phone.passes.keys();
  return { ...c, phone, serial: passSerial, stamps: () => phone.field(passSerial, "sellos") };
}
type Holder = Awaited<ReturnType<typeof withPhone>>;
const url = (h: Holder, kind: "passes" | "registration" | "list", over: { serial?: string; device?: string; type?: string } = {}) => {
  const { serial: s = h.serial, device = h.phone.id, type = PASS_TYPE_ID } = over;
  const base = `${ORIGIN}/api/wallet/apple/v1`;
  return kind === "passes" ? `${base}/passes/${type}/${s}` : `${base}/devices/${device}/registrations/${type}${kind === "list" ? "" : `/${s}`}`;
};
const auth = (token: string) => ({ authorization: ["ApplePass", token].join(" ") });
const tokenOf = (h: Holder) => h.phone.passes.get(h.serial)!.authenticationToken;

describe("recorrido completo", () => {
  test("descargar, registrar, sellar, avisar, listar y volver a descargar", async () => {
    const h = await withPhone({ email: "secreto@correo.test" });
    expect(h.stamps()).toBe("0 de 9");
    sim.pushes.length = 0;
    await adjust(h.cardId, 3);
    syncWalletAfterResponse(h.cardId);
    await settle();
    expect(sim.pushes.map(({ token, topic, body, status }) => ({ token, topic, body, status }))).toEqual([{ token: h.phone.pushToken, topic: PASS_TYPE_ID, body: "{}", status: 200 }]);
    expect(h.stamps()).toBe("3 de 9");
    expect(h.phone.log.slice(-2)).toEqual(["GET 200", "GET 200"]);
    expect(JSON.stringify([...h.phone.passes.values()])).not.toMatch(/secreto|correo\.test/);
    // Ya está al día: nada que avisar.
    expect(await pushAppleDue()).toEqual({ ok: true, sent: 0, gone: 0, failed: 0, remaining: 0 });
    // La base no guarda el identificador del aparato ni el token del pase.
    expect(JSON.stringify([await registrations(h.cardId), await db.admin("select * from private.wallet_apple_devices"), await db.admin("select * from public.wallet_passes")])).not.toMatch(new RegExp(`${h.phone.id}|${tokenOf(h)}`));
  });

  test("códigos: 201 nuevo, 200 repetido, 200 baja, 204 sin cambios", async () => {
    const h = await withPhone();
    const register = () => send(url(h, "registration"), { method: "POST", headers: auth(tokenOf(h)), body: JSON.stringify({ pushToken: h.phone.pushToken }) });
    expect((await register()).status).toBe(200);
    await settle();
    expect((await send(`${url(h, "list")}?passesUpdatedSince=${h.phone.tag}`)).status).toBe(204);
    const all = await send(url(h, "list"));
    expect([all.status, await all.json()]).toEqual([200, { serialNumbers: [h.serial], lastUpdated: h.phone.tag }]);
    // Una etiqueta ajena vale como ninguna.
    for (const since of ["ayer", "", "-1", "9".repeat(40), "1;drop"]) expect((await send(`${url(h, "list")}?passesUpdatedSince=${encodeURIComponent(since)}`)).status).toBe(200);
    expect(await h.phone.remove(h.serial)).toBe(200);
    expect(await registrations(h.cardId)).toEqual([]);
    expect(await db.admin("select * from private.wallet_apple_devices")).toEqual([]);
    expect((await send(url(h, "list"))).status).toBe(204);
  });

  test("seis sellos simultáneos terminan en el saldo correcto", async () => {
    const h = await withPhone();
    await Promise.all(Array.from({ length: 6 }, async () => { await adjust(h.cardId, 1); syncWalletAfterResponse(h.cardId); }));
    await settle();
    expect(h.stamps()).toBe("6 de 9");
  });

  test("un sello entre la descarga y el registro no se pierde", async () => {
    const c = await db.createCustomer();
    const phone = new Phone(send);
    sim.phones.set(phone.pushToken, phone);
    const pass = await download(c.cardId);
    await adjust(c.cardId, 2);
    await phone.add(pass);
    await settle();
    expect(phone.field([...phone.passes.keys()][0], "sellos")).toBe("2 de 9");
  });

  test("dos descargas cruzadas: si la vieja llega al final, el teléfono vuelve por la nueva", async () => {
    const h = await withPhone();
    await adjust(h.cardId, 1);
    let release = () => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    let first = true;
    let arrived = () => {};
    const waiting = new Promise<void>((resolve) => { arrived = resolve; });
    hold = async (fn) => {
      if (fn !== "wallet_apple_served" || !first) return;
      first = false;
      arrived();
      await held;
    };
    try {
      const old = h.phone.download(h.serial);
      await waiting;
      await adjust(h.cardId, 1);
      syncWalletAfterResponse(h.cardId);
      await settle();
      expect(h.stamps()).toBe("2 de 9");
      release();
      await old;
      expect(h.stamps()).toBe("1 de 9");
      await settle();
      expect(h.stamps()).toBe("2 de 9");
    } finally {
      hold = null;
    }
  });

  test("dos aparatos con la misma tarjeta; el token nuevo de un aparato reemplaza al viejo", async () => {
    const h = await withPhone();
    const second = new Phone(send);
    sim.phones.set(second.pushToken, second);
    await second.add(await download(h.cardId));
    await settle();
    await adjust(h.cardId, 1);
    syncWalletAfterResponse(h.cardId);
    await settle();
    expect([h.stamps(), second.field(h.serial, "sellos")]).toEqual(["1 de 9", "1 de 9"]);

    const fresh = randomBytes(32).toString("hex");
    expect((await send(url(h, "registration"), { method: "POST", headers: auth(tokenOf(h)), body: JSON.stringify({ pushToken: fresh.toUpperCase() }) })).status).toBe(200);
    await settle();
    sim.pushes.length = 0;
    await adjust(h.cardId, 1);
    await pushAppleCard(h.cardId);
    expect(sim.pushes.map((p) => p.token).sort()).toEqual([fresh, second.pushToken].sort());
  });
});

describe("seguridad", () => {
  test("token ajeno, vacío o de otro pase: 401 en todo, sin tocar la base", async () => {
    const [a, b] = [await withPhone(), await withPhone()];
    dbDown = true;
    for (const headers of [{}, auth(""), auth("x"), auth(tokenOf(b)), { authorization: ["Bearer", tokenOf(a)].join(" ") }]) {
      expect((await send(url(a, "passes"), { headers })).status).toBe(401);
      expect((await send(url(a, "registration"), { method: "DELETE", headers })).status).toBe(401);
      expect((await send(url(a, "registration"), { method: "POST", headers, body: "{}" })).status).toBe(401);
    }
    expect((await send(url(a, "passes", { type: "pass.otro" }), { headers: auth(tokenOf(a)) })).status).toBe(401);
    dbDown = false;
    expect(await registrations(a.cardId)).toHaveLength(1);
    // Número bien firmado pero inexistente.
    const ghost = randomBytes(16).toString("hex");
    expect((await send(url(a, "passes", { serial: ghost }), { headers: auth(passToken(appleWalletConfig()!, ghost)) })).status).toBe(401);
  });

  test("el pase de otro negocio no se abre con el token propio, y cada aparato solo lista lo suyo", async () => {
    const [b] = await db.admin<{ id: string }>("insert into public.businesses (slug, name) values ($1, 'Otro') returning id", [`otro-${randomUUID().slice(0, 8)}`]);
    const [cu] = await db.admin<{ id: string }>("insert into public.customers (business_id, display_name, privacy_version, privacy_accepted_at, contact_channel, contact_email, verified_at) values ($1, 'Beto', '2026-12-31', now(), 'email', 'b@b.test', now()) returning id", [b.id]);
    const [card] = await db.admin<{ id: string }>("insert into public.loyalty_cards (business_id, customer_id) values ($1, $2) returning id", [b.id, cu.id]);
    const foreign = randomBytes(16).toString("hex");
    await db.admin("insert into public.wallet_passes (card_id, platform, business_id, object_id) values ($1, 'apple', $2, $3)", [card.id, b.id, foreign]);
    const h = await withPhone();
    expect((await send(url(h, "passes", { serial: foreign }), { headers: auth(tokenOf(h)) })).status).toBe(401);
    expect((await send(url(h, "registration", { serial: foreign }), { method: "POST", headers: auth(tokenOf(h)), body: JSON.stringify({ pushToken: h.phone.pushToken }) })).status).toBe(401);
    expect(await registrations(card.id)).toEqual([]);
    const list = (await (await send(url(h, "list"))).json()) as { serialNumbers: string[] };
    expect(list.serialNumbers).toEqual([h.serial]);
    expect((await send(url(h, "list", { device: randomBytes(16).toString("hex") }))).status).toBe(204);
  });

  test("entradas mal formadas: 400 y nada guardado", async () => {
    const h = await withPhone();
    for (const body of ["", "no", "[]", "{}", '{"pushToken":5}', '{"pushToken":"zz"}', `{"pushToken":"${"a".repeat(401)}"}`, `{"pushToken":"${"a".repeat(64)}","x":"${"y".repeat(20_000)}"}`])
      expect((await send(url(h, "registration"), { method: "POST", headers: auth(tokenOf(h)), body })).status).toBe(400);
    expect((await send(url(h, "registration", { device: "corto" }), { method: "POST", headers: auth(tokenOf(h)), body: JSON.stringify({ pushToken: "a".repeat(64) }) })).status).toBe(400);
    expect(await db.admin("select push_token from private.wallet_apple_devices")).toEqual([{ push_token: h.phone.pushToken }]);
  });

  test("límites: peticiones por pase y aparatos por pase", async () => {
    const h = await withPhone();
    const codes = [];
    for (let i = 0; i < 65; i++) codes.push((await send(url(h, "registration", { device: "corto" }), { method: "DELETE", headers: auth(tokenOf(h)) })).status);
    expect(codes.at(-1)).toBe(429);
    const other = await withPhone();
    for (let i = 0; i < 12; i++) await call("wallet_apple_register", { p_device: randomBytes(32).toString("hex"), p_serial: other.serial, p_push_token: randomBytes(32).toString("hex") });
    expect(await registrations(other.cardId)).toHaveLength(10);
  });

  test("log: 200, acotado y sin identificadores; cuerpo basura no rompe", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const secret = randomBytes(16).toString("hex");
    expect((await send(`${ORIGIN}/api/wallet/apple/v1/log`, { method: "POST", body: JSON.stringify({ logs: [`error ${secret}`] }) })).status).toBe(200);
    expect((await send(`${ORIGIN}/api/wallet/apple/v1/log`, { method: "POST", body: "{" })).status).toBe(200);
    expect(warn.mock.calls).toEqual([["Apple Wallet, mensaje del aparato:", "error …"]]);
    warn.mockRestore();
  });

  test("nadie más que el servidor ejecuta o lee nada", async () => {
    const h = await withPhone();
    const people = [null, h.userId, owner.userId, (await db.createStaff("barista")).userId];
    const calls = [`wallet_apple_issue('${h.cardId}', 'x')`, `wallet_apple_pass('${h.serial}', 'x')`, `wallet_apple_served('${h.serial}', 1)`, "wallet_apple_register('a', 'b', 'c')", "wallet_apple_unregister('a', 'b')",
      "wallet_apple_updates('a', 1, 'x')", "wallet_apple_push_due('x')", "wallet_apple_push_done('[]')", "wallet_apple_forget()", `wallet_apple_status('${h.cardId}', 'x')`];
    for (const who of people) {
      for (const fn of calls) await expect(db.as(who, `select public.${fn}`)).rejects.toThrow(/permission denied/);
      for (const table of ["public.wallet_passes", "private.wallet_apple_devices", "private.wallet_apple_registrations"]) await expect(db.as(who, `select * from ${table}`)).rejects.toThrow(/permission denied/);
      await expect(db.as(who, "select nextval('private.wallet_apple_seq')")).rejects.toThrow(/permission denied/);
    }
    const tables = await db.admin("select relname from pg_class where relname like 'wallet\\_apple%' and relkind = 'r' and not relrowsecurity");
    expect(tables).toEqual([]);
    expect(await call("wallet_apple_register", { p_device: null, p_serial: h.serial, p_push_token: null })).toMatchObject({ code: "invalid_request" });
  });

  test("apagado o con la base caída: 503", async () => {
    const h = await withPhone();
    dbDown = true;
    expect((await send(url(h, "passes"), { headers: auth(tokenOf(h)) })).status).toBe(503);
    expect((await send(url(h, "list"))).status).toBe(503);
    dbDown = false;
    const token = tokenOf(h);
    vi.stubEnv("APPLE_PASS_KEY_BASE64", "");
    expect((await send(url(h, "passes"), { headers: auth(token) })).status).toBe(503);
    expect(await appleStatusForCard(h.cardId, "negocio-ejemplo")).toEqual({ offered: false, saved: false });
    expect(await issueApplePass(h.cardId)).toEqual({ ok: false, code: "not_configured" });
  });
});

describe("avisos que fallan", () => {
  test("APNs caído: el sello queda, nada lanza y la tarea lo recupera", async () => {
    const h = await withPhone();
    const second = await withPhone();
    const port = Number(new URL(sim.origin).port);
    await sim.stop();
    await adjust(second.cardId, 1);
    expect(await adjust(h.cardId, 2)).toMatchObject({ ok: true });
    syncWalletAfterResponse(h.cardId);
    await settle();
    expect((await registrations(h.cardId))[0]).toMatchObject({ attempts: 1, last_error: "APNs: sin conexión" });
    // El que falló espera su turno; sin conexión se intenta uno solo, no todo el lote.
    expect(await pushAppleDue()).toMatchObject({ ok: false, sent: 0, failed: 1, remaining: 1 });
    await sim.start(port);
    await forgetWaits();
    expect(await pushAppleDue()).toMatchObject({ ok: true, sent: 2, remaining: 0 });
    await settle();
    expect([h.stamps(), second.stamps()]).toEqual(["2 de 9", "1 de 9"]);
  });

  test("aviso perdido: se repite hasta que el aparato viene; duplicado: no cambia nada", async () => {
    const h = await withPhone();
    sim.lose = true;
    await adjust(h.cardId, 1);
    await pushAppleCard(h.cardId);
    await settle();
    expect(h.stamps()).toBe("0 de 9");
    expect(await pushAppleDue()).toMatchObject({ sent: 0 });
    sim.lose = false;
    await forgetWaits();
    expect(await pushAppleDue()).toMatchObject({ sent: 1 });
    await settle();
    expect(h.stamps()).toBe("1 de 9");
    await Promise.all([h.phone.refresh(), h.phone.refresh()]);
    expect(h.stamps()).toBe("1 de 9");
    // Un teléfono que nunca viene deja de recibir avisos.
    sim.lose = true;
    await adjust(h.cardId, 1);
    let sent = 0;
    for (let i = 0; i < 10; i++) { await forgetWaits(); sent += (await pushAppleDue())!.sent; }
    expect(sent).toBe(6);
    // Cuando vuelve a preguntar por su cuenta, recibe el saldo bueno.
    await h.phone.refresh();
    expect(h.stamps()).toBe("2 de 9");
  });

  test("descarga que falló tras avanzar la etiqueta: se vuelve a ofrecer", async () => {
    const h = await withPhone();
    await adjust(h.cardId, 1);
    const list = (await (await send(`${url(h, "list")}?passesUpdatedSince=${h.phone.tag}`)).json()) as { lastUpdated: string };
    h.phone.tag = list.lastUpdated;
    await h.phone.refresh();
    expect(h.stamps()).toBe("1 de 9");
  });

  test("token inválido borra el registro; uno renovado después de la fecha de Apple, no", async () => {
    for (const a of [{ status: 410, reason: "Unregistered", timestamp: Date.now() + 60_000 }, { status: 400, reason: "BadDeviceToken" }, { status: 400, reason: "DeviceTokenNotForTopic" }]) {
      const h = await withPhone();
      sim.answer = (t) => (t === h.phone.pushToken ? a : null);
      await adjust(h.cardId, 1);
      await pushAppleCard(h.cardId);
      expect(await registrations(h.cardId)).toEqual([]);
    }
    const h = await withPhone();
    sim.answer = () => ({ status: 410, reason: "Unregistered", timestamp: Date.now() - 3_600_000 });
    await adjust(h.cardId, 1);
    await pushAppleCard(h.cardId);
    expect(await registrations(h.cardId)).toHaveLength(1);
  });

  test("429, 500 y 403 conservan el registro; con todo rechazado se detiene a los tres", async () => {
    const holders: Holder[] = [];
    for (let i = 0; i < 30; i++) holders.push(await withPhone());
    for (const h of holders) { await adjust(h.cardId, 1); await db.admin("delete from private.rate_limit_hits"); }
    sim.answer = () => ({ status: 403, reason: "BadCertificate" });
    sim.pushes.length = 0;
    const run = await pushAppleDue();
    expect(run).toMatchObject({ ok: false, sent: 0, gone: 0, remaining: 30 });
    expect(sim.pushes.length).toBeLessThan(25);
    for (const [status, reason] of [[429, "TooManyRequests"], [500, "InternalServerError"]] as const) {
      sim.answer = () => ({ status, reason });
      await pushAppleCard(holders[0].cardId);
      expect((await registrations(holders[0].cardId))[0].last_error).toBe(`APNs ${status} ${reason}`);
    }
    sim.answer = () => null;
    await forgetWaits();
    expect(await pushAppleDue()).toMatchObject({ ok: true, sent: 30, remaining: 0 });
    await settle();
    expect(holders.map((h) => h.stamps())).toEqual(Array(30).fill("1 de 9"));
  }, 60_000);

  test("certificado vencido: no avisa ni entrega, pero acepta bajas", async () => {
    const h = await withPhone();
    const token = tokenOf(h);
    vi.useFakeTimers({ now: Date.now() + 400 * 86_400_000, toFake: ["Date"] });
    try {
      expect(await pushAppleDue()).toBeNull();
      expect(await appleStatusForCard(h.cardId, "negocio-ejemplo")).toMatchObject({ offered: false, saved: true });
      expect((await send(url(h, "passes"), { headers: auth(token) })).status).toBe(503);
      expect((await send(url(h, "list"))).status).toBe(503);
      expect(await h.phone.remove(h.serial)).toBe(200);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("cambios del negocio y bajas", () => {
  test("diseño y regla avisan a todos; renombrar el enlace también", async () => {
    const [a, b] = [await withPhone(), await withPhone()];
    const refresh = async () => { refreshWalletDesignAfterResponse(IDS.business); await settle(); };
    await db.admin("update public.businesses set card_background_color = '#123456' where id = $1", [IDS.business]);
    await refresh();
    for (const h of [a, b]) expect(h.phone.passes.get(h.serial)!.backgroundColor).toBe("rgb(18, 52, 86)");
    const publish = async (required: number) => {
      const rules = { name: "Tarjeta de sellos", rewardDescription: "Una recompensa", stampsRequired: required, rewardCap: { kind: "fixed", maxCents: 5000 } };
      expect(await db.rpc(owner.userId, "publish_campaign_version", [IDS.campaign, JSON.stringify(rules), "Prueba de Apple"])).toMatchObject({ ok: true });
    };
    await publish(6);
    await refresh();
    expect([a.stamps(), b.stamps()]).toEqual(["0 de 6", "0 de 6"]);
    await publish(9);
    await refresh();
    await db.admin("update public.businesses set slug = 'enlace-nuevo' where id = $1", [IDS.business]);
    try {
      await refresh();
      expect(a.phone.field(a.serial, "abrir")).toBe(`${ORIGIN}/c/enlace-nuevo/tarjeta`);
    } finally {
      await db.admin("update public.businesses set slug = 'negocio-ejemplo' where id = $1", [IDS.business]);
    }
    await refresh();
    sim.pushes.length = 0;
    await refresh();
    expect(sim.pushes).toEqual([]);
  });

  test("cerrar el negocio lo detecta la tarea: sigue el pase, sin prometer sellos ni ofrecer otros", async () => {
    const h = await withPhone();
    await db.setSubscription(IDS.business, "active", { suspended_at: "now() - interval '1 day'", current_period_end: "now() + interval '9 days'" });
    try {
      expect(await pushAppleDue()).toMatchObject({ sent: 1 });
      await settle();
      expect(h.phone.field(h.serial, "siguiente")).toBe("Por ahora no suma sellos");
      expect(h.phone.passes.get(h.serial)!.voided).toBe(false);
      expect(await issueApplePass(h.cardId)).toEqual({ ok: false, code: "program_closed" });
      expect(await appleStatusForCard(h.cardId, "negocio-ejemplo")).toEqual({ offered: false, saved: true });
    } finally {
      await db.setSubscription(IDS.business);
    }
  });

  test("eliminar los datos: pase sin nombre y marcado como no válido, y después se olvida el aparato", async () => {
    const h = await withPhone();
    expect(h.phone.field(h.serial, "cliente")).toBe("Ana");
    await db.rpc(h.userId, "delete_my_customer_data", ["negocio-ejemplo", "privacidad"]);
    await pushAppleCard(h.cardId);
    await settle();
    expect(h.phone.passes.get(h.serial)!.voided).toBe(true);
    expect(JSON.stringify([...h.phone.passes.values()])).not.toContain("Ana");
    await pushAppleDue();
    expect(await registrations(h.cardId)).toHaveLength(1);
    await db.admin("update public.wallet_passes set served_at = now() - interval '2 days' where card_id = $1", [h.cardId]);
    await pushAppleDue();
    expect(await registrations(h.cardId)).toEqual([]);
    expect(await issueApplePass(h.cardId)).toEqual({ ok: false, code: "card_not_found" });
  });

  test("si el aparato nunca vuelve, se olvida a los 90 días", async () => {
    const h = await withPhone();
    sim.lose = true;
    await db.rpc(h.userId, "delete_my_customer_data", ["negocio-ejemplo", "privacidad"]);
    await pushAppleDue();
    expect(await registrations(h.cardId)).toHaveLength(1);
    await db.admin("update public.customers set deleted_at = now() - interval '91 days' where id = (select customer_id from public.loyalty_cards where id = $1)", [h.cardId]);
    await pushAppleDue();
    expect(await registrations(h.cardId)).toEqual([]);
  });
});

describe("oferta y tarea programada", () => {
  test("lista de negocios de prueba", async () => {
    const c = await db.createCustomer();
    expect(await appleStatusForCard(c.cardId, "negocio-ejemplo")).toEqual({ offered: true, saved: false });
    vi.stubEnv("APPLE_WALLET_TEST_BUSINESSES", "otro");
    expect(await appleStatusForCard(c.cardId, "negocio-ejemplo")).toEqual({ offered: false, saved: false });
  });

  test("Google y Apple juntos: la tarea atiende a los dos, y ninguno cuenta los pases del otro", async () => {
    const h = await withPhone();
    const google = await new WalletSimulator().start();
    try {
      for (const [k, v] of Object.entries({ ...walletSimulatorEnv(google), GOOGLE_WALLET_LOGO_URL: "https://loyalty.test/logo.png" })) vi.stubEnv(k, v);
      expect(await syncStalePasses()).toMatchObject({ ok: true, classes: 0, passes: 0, remaining: 0 });
      await adjust(h.cardId, 1);
      const run = (a?: string) => cron(new Request("http://app/api/wallet/sincronizar", { method: "POST", headers: a ? { authorization: a } : {} }));
      expect((await run()).status).toBe(401);
      const r = await run(["Bearer", cronSecret].join(" "));
      expect([r.status, await r.json()]).toEqual([200, { ok: true, classes: 0, passes: 0, failed: 0, remaining: 0, apple: { ok: true, sent: 1, gone: 0, failed: 0, remaining: 0 } }]);
      await settle();
      expect(h.stamps()).toBe("1 de 9");
      await google.stop();
      sim.answer = () => ({ status: 500 });
      await adjust(h.cardId, 1);
      expect((await run(["Bearer", cronSecret].join(" "))).status).toBe(500);
    } finally {
      await google.stop().catch(() => undefined);
    }
  });
});
