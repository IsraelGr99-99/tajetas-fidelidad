import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";
import { DEFAULT_CARD_THEME } from "@/domain/loyalty/branding";
import type { BillingStatus, PlatformBilling } from "@/domain/billing/status";
import type { PlatformSubscription, Subscription } from "@/domain/subscription/subscription";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {}, replace() {} }) }));
vi.mock("@/app/tarjeta/actions", () => ({}));
vi.mock("@/actions/platform", () => ({ setSubscriptionAction: async () => ({ ok: false, message: null }), setSignupsAction: async () => ({ ok: false, message: null }), refreshBusinessBillingAction: async () => ({ ok: false, message: null }), resolveBillingNoticeAction: async () => ({ ok: false, message: null }) }));
vi.mock("@/actions/billing", () => ({ acceptPlatformTermsAction: async () => ({}), openPortalAction: async () => ({}), startCheckoutAction: async () => ({}) }));
vi.mock("@/actions/management", () => ({ setOwnEnrollmentAction: async () => ({ ok: false, message: null }) }));
vi.mock("@/actions/signup", () => ({ createOwnBusinessAction: async () => ({ ok: false, message: null }) }));

const { CardQr } = await import("@/components/customer/CardQr");
const { ProgramIntro } = await import("@/components/customer/ProgramIntro");
const { SubscriptionDetail } = await import("@/components/subscription/SubscriptionDetail");
const { BillingSection } = await import("@/components/subscription/BillingSection");
const { BillingOverviewCard, BillingPanel } = await import("@/components/platform/BillingPanel");
const { SubscriptionPanel } = await import("@/components/platform/SubscriptionPanel");
const { SignupSwitch } = await import("@/components/platform/SignupSwitch");
const { EnrollmentSection } = await import("@/app/(personal)/negocio/marca/EnrollmentSection");
const { SignupBusinessForm } = await import("@/app/registro/SignupBusinessForm");
const { LoyaltyLanding } = await import("@/components/marketing/LoyaltyLanding");

const html = renderToStaticMarkup;
const MONEY = /\$\s?\d|MXN|USD|precio|al mes|mensual/i;
/** «al pagar» en la caja del negocio es otra cosa: aquí se busca la deuda del negocio. */
const PAYMENT = /\bpagos?\b|suscripci|cobr|venci/i;

describe("tarjeta del cliente", () => {
  const card = (program: "open" | "redeem_only" | "closed", rewardsAvailable: number) =>
    html(createElement(CardQr, { cardId: "c", cardVersion: 1, rewardsAvailable, stampsBalance: 2, stampsRequired: 5, nextReward: null, theme: DEFAULT_CARD_THEME, program }));
  test("con el programa abierto pide su código, como siempre", () => {
    expect(card("open", 0)).toContain("Generando…");
    expect(card("open", 0)).toContain("Muestra este código al pagar");
  });
  test("solo canje: sin código de visita, y ofrece canjear si hay algo ganado", () => {
    expect(card("redeem_only", 1)).toContain("Canjear mi recompensa");
    expect(card("redeem_only", 0)).not.toContain("Canjear mi recompensa");
    for (const rewards of [0, 1]) {
      expect(card("redeem_only", rewards)).toContain("Por ahora no se suman sellos");
      expect(card("redeem_only", rewards)).not.toContain("Generando…");
    }
  });
  test("cerrado: ni código ni canje; nunca se habla de pagos", () => {
    expect(card("closed", 1)).not.toContain("Canjear mi recompensa");
    for (const program of ["redeem_only", "closed"] as const) expect(card(program, 1)).not.toMatch(PAYMENT);
  });
});

test("página pública en pausa: sin altas, con acceso para quien ya tiene tarjeta y sin motivo", () => {
  const page = (program: "open" | "redeem_only") => html(createElement(ProgramIntro, {
    accessHref: "/c/sol/tarjeta/acceso", profile: { theme: DEFAULT_CARD_THEME, enrollmentOpen: true, configured: true, rule: null, program, brand: { headline: null, description: null, cta: null, terms: null } },
  }));
  expect(page("open")).toContain("Entrar o crear mi tarjeta");
  expect(page("redeem_only")).toContain("Entrar a mi tarjeta");
  expect(page("redeem_only")).toContain("no hay tarjetas nuevas");
  expect(page("redeem_only")).not.toMatch(PAYMENT);
});

const NOW = Date.parse("2027-01-10T18:00:00Z");
const base: Subscription = {
  state: "trial", access: "full", trial_ends_at: "2027-01-20T18:00:00Z", current_period_end: null,
  grace_from: "2027-01-20T18:00:00Z", redeem_from: "2027-01-27T18:00:00Z", closed_from: "2027-03-28T18:00:00Z",
};

const status: BillingStatus = { ok: true, terms_accepted_at: "2027-01-01T18:00:00Z", remote_status: null, first_charge_at: null, block: null, checkout_trial_end: base.trial_ends_at, has_customer: false, synced_at: null, sync_failed: false };
const pay = (change: Partial<BillingStatus> = {}, over: Partial<Parameters<typeof BillingSection>[0]["billing"]> = {}, subscription = base) =>
  createElement(BillingSection, { businessId: "b", businessName: "Panadería Sol", subscription, billing: { status: { ...status, ...change }, plan: { amountCents: 12_345, taxInclusive: null }, configured: true, testMode: false, ...over } });

test("suscripción del dueño: estado, fechas y pago honestamente no disponible, sin precio", () => {
  const none = pay({}, { plan: null, configured: false });
  const trial = html(createElement(SubscriptionDetail, { subscription: base, now: NOW, payment: none }));
  for (const text of ["En prueba", "Te quedan 10 días", "20 ene 2027", "27 ene 2027", "28 mar 2027", "Aún no disponible", "no se te ha cobrado nada"]) expect(trial).toContain(text);
  expect(trial).not.toMatch(MONEY);
  const courtesy = html(createElement(SubscriptionDetail, { subscription: { ...base, state: "courtesy", grace_from: null, redeem_from: null, closed_from: null }, now: NOW, payment: pay({ block: "courtesy" }) }));
  expect(courtesy).toContain("sin fecha de vencimiento");
  expect(courtesy).not.toContain("prueba terminó");
});

describe("pago del dueño", () => {
  test("durante la prueba: precio de Stripe, hoy no se cobra y qué día sí", () => {
    const page = html(pay());
    for (const text of ["$123.45", "al mes", "Hoy no se te cobra", "20 ene 2027", "Conservas todos los días", "Registrar mi tarjeta en Stripe", "hasta que canceles"]) expect(page).toContain(text);
    expect(page).toContain('name="chargeNow" value="false"');
  });
  test("prueba terminada: se cobra hoy, dicho antes de pagar", () => {
    const page = html(pay({ checkout_trial_end: null }));
    expect(page).toContain("Se cobra hoy");
    expect(page).toContain('name="chargeNow" value="true"');
    expect(page).not.toContain("Hoy no se te cobra");
  });
  test("si el primer cobro se recorre por el margen de Stripe, lo dice", () => expect(html(pay({ checkout_trial_end: "2027-01-22T18:00:00Z" }))).toContain("se recorre un poco a tu favor"));
  test("sin términos aceptados no hay botón de pago", () => {
    const page = html(pay({ terms_accepted_at: null }));
    expect(page).toContain("Aceptar y continuar");
    expect(page).not.toMatch(/en Stripe<\/button>/);
  });
  test("ya contratada, suspendida, en cortesía o sin datos: nunca ofrece otra contratación", () => {
    for (const change of [{ block: "already_subscribed", remote_status: "active", has_customer: true }, { block: "suspended" }, { block: "courtesy" }] as Partial<BillingStatus>[])
      expect(html(pay(change))).not.toMatch(/Pagar en Stripe|Registrar mi tarjeta|\$\d/);
    expect(html(pay({ block: "already_subscribed", remote_status: "past_due", has_customer: true }))).toContain("Resolver mi pago en Stripe");
    expect(html(pay({}, { status: null }))).not.toContain("<button");
  });
  test("con llaves de prueba lo advierte", () => {
    expect(html(pay({}, { testMode: true }))).toContain("Modo de prueba");
    expect(html(pay())).not.toContain("Modo de prueba");
  });
});

test("panel: cobro, error de sincronización, pendientes y conciliación atrasada", () => {
  const billing: PlatformBilling = { livemode: true, remote_status: "active", subscription_id: "sub_1", first_charge_at: null, synced_at: "2027-01-09T18:00:00Z", sync_error: "stripe_unreachable", sync_error_at: null,
    checkout_open: false, last_event: { type: "invoice.paid", status: "failed", code: "x", at: "2027-01-09T18:00:00Z" }, notices: [{ id: 1, kind: "dispute", at: "2027-01-09T18:00:00Z" }] };
  const page = html(createElement(BillingPanel, { businessId: "b", billing, suspended: true }));
  for (const text of ["Al corriente", "invoice.paid", "Stripe no respondió", "Contracargo", "Marcar como revisado", "Consultar Stripe ahora", "se anulan en Stripe"]) expect(page).toContain(text);
  expect(html(createElement(BillingPanel, { businessId: "b", billing: null, suspended: false }))).not.toContain("<button");
  const card = (last: string | null, mode: "off" | "live") => html(createElement(BillingOverviewCard, { now: NOW, mode, overview: { ok: true, last_finished_at: last, last_error: null, accounts: 1, attention: [], orphans: [] } }));
  expect(card("2027-01-08T18:00:00Z", "live")).toContain("no ha terminado en más de un día");
  expect(card("2027-01-10T17:00:00Z", "live")).not.toContain("más de un día");
  expect(card(null, "off")).toContain("sin configurar");
});

describe("panel de plataforma", () => {
  const panel = (change: Partial<PlatformSubscription>) => html(createElement(SubscriptionPanel, {
    businessId: "b", subscription: { ...base, version: 1, status: "trial", suspended_at: null, billing_managed: false, history: [], ...change },
  }));
  test("ofrece solo lo que aplica a cada estado", () => {
    expect(panel({})).toMatch(/Extender prueba.*Dar cortesía.*Suspender/);
    expect(panel({ status: "courtesy", state: "courtesy" })).not.toContain("Dar cortesía");
    const suspended = panel({ state: "suspended", access: "redeem_only", suspended_at: "2027-01-09T18:00:00Z" });
    expect(suspended).toContain(">Reactivar<");
    expect(suspended).not.toContain(">Suspender<");
    const managed = panel({ status: "active", state: "active", billing_managed: true });
    expect(managed).not.toMatch(/Extender prueba|Dar cortesía/);
    expect(managed).toContain("cancélala primero en Stripe");
  });
  test("muestra el motivo escapado", () => expect(panel({ history: [{ action: "suspend", reason: "Motivo <x>", at: "2027-01-09T18:00:00Z" }] })).toContain("Motivo &lt;x&gt;"));
  test("interruptor del registro: si no se sabe el estado no ofrece cambiarlo", () => {
    expect(html(createElement(SignupSwitch, { status: "closed" }))).toContain("Abrir registro de negocios");
    expect(html(createElement(SignupSwitch, { status: "open" }))).toContain("Cerrar registro de negocios");
    expect(html(createElement(SignupSwitch, { status: "unavailable" }))).not.toContain("<button");
  });
});

test("el dueño abre el registro de clientes solo con el aviso completo y el programa activo", () => {
  const complete = { headline: null, description: null, cta: null, terms: null, privacyResponsible: "Sol", privacyAddress: "Calle 1", privacyEmail: "p@sol.test" };
  const section = (change: object) => html(createElement(EnrollmentSection, { profile: { brand: complete, enrollmentOpen: false }, isOwner: true, paused: false, privacyHref: "/c/sol/privacidad", ...change }));
  expect(section({})).toContain(">Abrir registro<");
  expect(section({ profile: { brand: { ...complete, privacyAddress: null }, enrollmentOpen: false } })).toContain("domicilio");
  for (const change of [{ profile: { brand: { ...complete, privacyAddress: null }, enrollmentOpen: false } }, { paused: true }, { isOwner: false }]) expect(section(change)).not.toContain("<button");
  expect(section({ profile: { brand: complete, enrollmentOpen: true }, paused: true })).toContain(">Cerrar registro<");
});

test("formulario de registro: etiquetas, borrador a la vista y sin precio ni datos de pago", () => {
  const page = html(createElement(SignupBusinessForm, { publicPrefix: "https://loyalty.test/c/" }));
  for (const id of ["ownerName", "name", "slug", "branchName", "stampsRequired", "rewardDescription"]) expect(page).toMatch(new RegExp(`<label for="${id}"`));
  expect(page).toContain("borrador");
  expect(page).not.toContain('checked=""');
  expect(page).not.toMatch(MONEY);
});

test("portada: el registro solo aparece cuando está abierto, y nunca un precio", () => {
  for (const locale of ["es", "en"] as const) {
    expect(html(createElement(LoyaltyLanding, { locale }))).not.toContain('href="/registro"');
    const open = html(createElement(LoyaltyLanding, { locale, signupOpen: true }));
    expect(open).toContain('href="/registro"');
    expect(open).not.toMatch(/\$\s?\d|MXN|USD/);
  }
});
