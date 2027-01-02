import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";
import { type AuditEntry, auditActor, auditHref, auditText, parseAuditQuery } from "@/domain/platform/audit";
import { ATTENTION_REASONS, type Attention, attentionView, BUSINESS_FILTERS, businessesHref, parseBusinessQuery, type PlatformHome, platformHomeSchema, STATE_ORDER } from "@/domain/platform/overview";
import { billingFacts, type ServiceFacts, serviceRows } from "@/domain/platform/service";
import { SUBSCRIPTION_STATES } from "@/domain/subscription/subscription";

vi.mock("server-only", () => ({}));
const { AttentionList } = await import("@/components/platform/AttentionList");
const { HomeSummary, StateBreakdown, TrialBreakdown } = await import("@/components/platform/HomeNumbers");
const { BusinessList } = await import("@/components/platform/BusinessList");

const html = renderToStaticMarkup;
const NOW = Date.parse("2027-01-10T18:00:00Z");
const ID = "00000000-0000-4000-8000-000000000001";
const JARGON = /webhook|RPC|payload|null|undefined|NaN|timeout|cron|env\b|slug/i;
const MONEY = /\$\s?\d|MXN|USD/;
const numbers: PlatformHome["numbers"] = { total: 12, demo: 2, states: { trial: 5, active: 4, grace: 3 }, signups: { d7: 1, d30: 6 }, trials: { contracted: 4, lost: 3, running: 5, other: 0 } };
const view = (a: Partial<Attention>) => attentionView({ reason: "trial_ending", due: "2027-01-12T18:00:00Z", detail: null, ...a }, NOW);

describe("direcciones de la lista", () => {
  test("cada filtro va y vuelve, y no hay dos con la misma dirección", () => {
    for (const { code } of BUSINESS_FILTERS) expect(parseBusinessQuery(Object.fromEntries(new URL(businessesHref({ filter: code, state: "trial", sort: "idle_first", page: 3, q: "sol" }), "http://x").searchParams)))
      .toEqual({ q: "sol", state: "trial", filter: code, sort: "idle_first", page: 3 });
    expect(new Set(BUSINESS_FILTERS.map((f) => f.url)).size).toBe(BUSINESS_FILTERS.length);
    for (const r of ATTENTION_REASONS) expect(BUSINESS_FILTERS.map((f) => f.code)).toContain(`attention:${r}`);
  });
  test("lo desconocido se ignora", () => {
    expect(parseBusinessQuery({ estado: "x", ver: ["a", "b"], orden: "name", pagina: "-1", q: undefined })).toEqual({ q: "", state: null, filter: null, sort: "newest", page: 1 });
    expect(businessesHref()).toBe("/plataforma/negocios");
  });
});

describe("portada", () => {
  test("los números enlazan a su lista y el total está a la vista", () => {
    expect([...STATE_ORDER].sort()).toEqual([...SUBSCRIPTION_STATES].sort());
    const page = html(createElement(StateBreakdown, { numbers }));
    expect(page).toContain('href="/plataforma/negocios?estado=grace"');
    expect(page).toMatch(/Total<\/span><span[^>]*>12</);
    expect(page).not.toContain("Pago vencido");
    // Si la base llegara a devolverlo, se muestra: la suma siempre cuadra.
    expect(html(createElement(StateBreakdown, { numbers: { ...numbers, states: { past_due: 1 } } }))).toContain("Pago vencido");
    const summary = html(createElement(HomeSummary, { numbers, attention: 7 }));
    for (const part of ['ver=atencion"', 'ver=altas-7"', 'ver=altas-30"', 'ver=prueba-contrato"', "con 2 de demostración", "De 7 que ya contrataron o terminaron"]) expect(summary).toContain(part);
  });
  test("sin dinero, sin jerga y sin inventar cuando no hay datos", () => {
    const empty = { total: 0, demo: 0, states: {}, signups: { d7: 0, d30: 0 }, trials: { contracted: 0, lost: 0, running: 0, other: 0 } };
    const all = [numbers, empty].map((n) => html(createElement("div", null, createElement(HomeSummary, { numbers: n, attention: 0 }), createElement(StateBreakdown, { numbers: n }), createElement(TrialBreakdown, { trials: n.trials })))).join("");
    expect(all).not.toMatch(MONEY);
    expect(all.replace(/<[^>]+>/g, " ")).not.toMatch(JARGON);
    expect(all).toContain("el precio del servicio todavía no está definido");
    expect(all).toContain("Todavía no termina ninguna prueba");
  });
  test("un estado que la app no conoce no se cuela como válido", () => expect(platformHomeSchema.shape.numbers.safeParse({ ...numbers, states: { nuevo: 1 } }).success).toBe(false));
});

describe("pendientes", () => {
  test("dicen cuánto queda, qué sigue y a dónde ir", () => {
    expect(view({}).title).toBe("Su prueba termina en 2 días");
    expect(view({ due: "2027-01-10T19:00:00Z" }).title).toBe("Su prueba termina en 1 día");
    expect(view({ reason: "payment_overdue", detail: "grace", due: "2027-01-11T17:00:00Z" })).toMatchObject({ tone: "danger", title: "Pago vencido: le queda 1 día de gracia", hash: "cobro-negocio" });
    expect(view({ reason: "payment_overdue", detail: "redeem_only", due: "2027-01-05T18:00:00Z" }).title).toContain("ya solo puede canjear");
    expect(view({ reason: "owner_access", detail: "no_second_factor" }).hash).toBe("accesos");
    // La fecha es la del centro de México: a las 5:59 UTC todavía es el día anterior.
    expect(view({ reason: "no_program", due: "2027-01-02T05:59:59Z" }).detail).toContain("1 de enero de 2027");
    for (const reason of ATTENTION_REASONS) for (const detail of [null, "desconocido"]) {
      const v = view({ reason, detail });
      expect(`${v.title} ${v.detail} ${v.action}`).not.toMatch(JARGON);
      expect(["cobro-negocio", "suscripcion", "dueno", "accesos", "puesta-en-marcha"]).toContain(v.hash);
    }
  });
  test("el botón nombra al negocio y el nombre va escapado", () => {
    const list = html(createElement(AttentionList, { now: NOW, items: [{ id: ID, name: "Sol <b>", reason: "trial_ending", due: "2027-01-12T18:00:00Z", detail: null, others: ["no_customers"] }] }));
    expect(list).toContain(`href="/plataforma/negocios/${ID}#suscripcion"`);
    expect(list).toContain("de Sol &lt;b&gt;");
    expect(list).toContain("También: sin clientes.");
  });
});

test("la lista muestra uso y pendientes; sin actividad lo dice", () => {
  const list = html(createElement(BusinessList, { now: NOW, businesses: [{ id: ID, slug: "sol", name: "Sol", is_demo: false, enrollment_open: false, created_at: "2027-01-01T18:00:00Z", has_owner: false, subscription: null,
    usage: { customers: 3, stamps_30d: 40, redeems_30d: 2, last_activity_at: null }, attention: [{ reason: "owner_access", detail: "no_owner", due: "2027-01-01T18:00:00Z" }] }] }));
  for (const part of ["Sellos en 30 días", ">40<", "Ninguna", "Sin dueño", "Nadie puede entrar como dueño"]) expect(list).toContain(part);
});

describe("bitácora", () => {
  const entry = (change: Partial<AuditEntry>): AuditEntry => ({ id: 1, action: "platform.subscription_set", outcome: "success", at: "2027-01-10T18:00:00Z", actor: "admin", actor_email: "israel@plataforma.test", business_id: ID, business_name: "Sol", subject: null, reason: null, details: {}, ...change });
  test("dice la acción en palabras y no esconde las que no conoce", () => {
    expect(auditText(entry({ details: { action: "extend_trial", days: 1, before: { status: "courtesy" }, after: { status: "trial" } } }))).toEqual({ title: "Suscripción: extensión de la prueba", detail: "Agregó 1 día. De «Cortesía» a «En prueba»." });
    expect(auditText(entry({ action: "platform.enrollment_set", details: { open: false } })).title).toBe("Cerró el registro de clientes");
    expect(auditText(entry({ action: "platform.nueva" })).title).toContain("platform.nueva");
    expect(auditText(entry({ outcome: "denied", details: { code: "forbidden" } })).detail).toBe("No se hizo. La cuenta no administra la plataforma.");
  });
  test("nunca muestra el correo de quien no administra", () => {
    expect(auditActor(entry({ actor: "outsider", actor_email: "ajeno@correo.test" }))).toBe("Una cuenta que no administra la plataforma");
    expect(auditActor(entry({ actor: "system", actor_email: null }))).toBe("Directo en la base o el servidor");
  });
  test("filtros: van y vuelven; las fechas imposibles se ignoran", () => {
    const q = { kind: "denied", actor: ID, business: "sol", from: "2027-01-01", to: "2027-01-31", before: 99 };
    expect(parseAuditQuery(Object.fromEntries(new URL(auditHref(q), "http://x").searchParams))).toEqual(q);
    expect(parseAuditQuery({ tipo: "x", quien: "yo", desde: "2027-02-30", hasta: "ayer", antes: "0" })).toEqual({ kind: "changes", actor: null, business: "", from: null, to: null, before: null });
  });
});

describe("estado del servicio", () => {
  const facts: ServiceFacts = { billing: { status: "off", reason: "missing" }, reconcileTask: false, captchaSiteKey: false, captchaRequired: false, googleWallet: "off", appleWallet: { status: "off" }, walletTask: false, serverKey: false, trialEmails: "off", noticesTask: false };
  const row = (id: string, change: Partial<ServiceFacts> = {}) => serviceRows({ ...facts, ...change }).find((r) => r.id === id)!;
  test("sin configurar lo dice; lo que no se puede comprobar no se da por bueno", () => {
    expect(row("cobro").status).toBe("No");
    expect(row("cobro", { billing: { status: "ready", mode: "test", simulated: false } })).toMatchObject({ tone: "warn", status: "Sí, modo de prueba" });
    expect(row("cobro", { billing: { status: "ready", mode: "live", simulated: false } })).toMatchObject({ tone: "ok", status: "Sí, cobros reales" });
    expect(row("correo", { serverKey: true })).toMatchObject({ tone: "neutral", status: "No se puede comprobar" });
    expect(row("google-wallet", { googleWallet: "demo" })).toMatchObject({ tone: "warn", status: "Sí, en demostración" });
    expect(row("google-wallet", { googleWallet: "incomplete" })).toMatchObject({ tone: "warn", status: "Mal configurado" });
    expect(row("google-wallet", { googleWallet: "public" })).toMatchObject({ tone: "ok" });
    // Su tarea programada solo importa cuando Wallet está encendido.
    expect(row("wallet-tarea")).toBeUndefined();
    expect(row("wallet-tarea", { googleWallet: "public" })).toMatchObject({ tone: "warn", status: "No" });
    expect(row("wallet-tarea", { googleWallet: "public", walletTask: true })).toMatchObject({ tone: "ok" });
  });
  test("Apple Wallet: apagado, mal escrito, vigente, por vencer y vencido", () => {
    const now = Date.parse("2027-01-01T18:00:00Z");
    const ready = { status: "ready" as const, simulated: false, limited: false, validFrom: now - 86_400_000, validTo: now + 300 * 86_400_000 };
    const apple = (appleWallet: ServiceFacts["appleWallet"]) => serviceRows({ ...facts, appleWallet }, null, now).find((r) => r.id === "apple-wallet")!;
    expect(row("apple-wallet")).toMatchObject({ tone: "neutral", status: "No" });
    expect(apple({ status: "incomplete", problem: "Falta APPLE_TEAM_ID." })).toMatchObject({ tone: "warn", status: "Mal configurado", detail: expect.stringContaining("Falta APPLE_TEAM_ID.") });
    expect(apple(ready)).toMatchObject({ tone: "ok", status: "Sí, para todos", detail: expect.stringContaining("2027") });
    expect(apple({ ...ready, limited: true })).toMatchObject({ tone: "warn", status: "Sí, solo de prueba" });
    expect(apple({ ...ready, simulated: true })).toMatchObject({ tone: "warn", status: "Sí, simulado" });
    expect(apple({ ...ready, validTo: now + 45 * 86_400_000 })).toMatchObject({ tone: "warn", status: "Vence en 45 días" });
    expect(apple({ ...ready, validTo: now + 1000 })).toMatchObject({ status: "Vence en 1 día" });
    expect(apple({ ...ready, validTo: now })).toMatchObject({ tone: "warn", status: "Certificado vencido", detail: expect.stringContaining("ya no se actualizan") });
    expect(apple({ ...ready, validFrom: now + 1 })).toMatchObject({ tone: "warn", status: "Certificado aún no válido" });
    expect(row("wallet-tarea", { appleWallet: ready })).toMatchObject({ tone: "warn", status: "No" });
  });
  test("avisos de la prueba: apagados, a medias, de prueba, con fallos y bien", () => {
    const fine = { ok: true as const, failed: 0, pending: 0, last_sent_at: null };
    const notice = (change: Partial<ServiceFacts>, s: Parameters<typeof serviceRows>[1] = fine) => serviceRows({ ...facts, billing: { status: "ready", mode: "live", simulated: false }, serverKey: true, noticesTask: true, ...change }, s).find((r) => r.id === "avisos-prueba")!;
    expect(row("avisos-prueba")).toMatchObject({ tone: "neutral", status: "No" });
    expect(notice({ trialEmails: "incomplete" })).toMatchObject({ tone: "warn", status: "Mal configurado" });
    expect(notice({ trialEmails: "ready", billing: facts.billing })).toMatchObject({ tone: "warn", status: "Esperando al cobro" });
    expect(notice({ trialEmails: "ready", noticesTask: false })).toMatchObject({ tone: "warn", status: "Falta la tarea" });
    expect(notice({ trialEmails: "ready", serverKey: false })).toMatchObject({ tone: "warn" });
    expect(notice({ trialEmails: "ready" }, null)).toMatchObject({ tone: "warn", status: "No se pudo consultar" });
    expect(notice({ trialEmails: "limited" })).toMatchObject({ tone: "warn", status: "Sí, solo de prueba" });
    expect(notice({ trialEmails: "simulated" })).toMatchObject({ tone: "warn", status: "Sí, simulado" });
    expect(notice({ trialEmails: "ready" })).toMatchObject({ tone: "ok", status: "Sí", detail: expect.stringContaining("Todavía no ha salido ninguno") });
    expect(notice({ trialEmails: "ready" }, { ...fine, failed: 1, pending: 2, last_sent_at: "2027-01-10T18:00:00Z" })).toMatchObject({
      tone: "warn", status: "Con fallos recientes", detail: expect.stringMatching(/1 no salió y no se repetirá; 2 quedaron pendientes\. El último salió el 10 ene 2027/),
    });
  });
  test("ningún valor de configuración llega a la pantalla", async () => {
    const marks = ["valor-uno", "valor-dos", "valor-tres"];
    const config = { mode: "test", secretKey: marks[0], webhookSecret: marks[1], priceId: marks[2], acceptedPrices: new Set(marks), simulator: null, onlyBusinesses: null } as const;
    expect(JSON.stringify(serviceRows({ ...facts, billing: billingFacts({ status: "ready", config }) }))).not.toMatch(/valor-/);
    expect(JSON.stringify(billingFacts({ status: "invalid", problem: marks[0] }))).not.toMatch(/valor-/);
  });
});
