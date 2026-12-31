import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup as html } from "react-dom/server";
import { beforeEach, describe, expect, test, vi } from "vitest";
import type { BillingStatus } from "@/domain/billing/status";
import { contractExplanation, contractView } from "@/domain/billing/status";
import { EMPTY_BRAND, businessBrandSchema } from "@/domain/customer/business-profile";
import { type HistoryEntry, describeHistoryEntry } from "@/domain/customer/card";
import { describeCardChange } from "@/domain/customer/card-status";
import { OTP_MINUTES, RESEND_SECONDS } from "@/domain/customer/contact";
import { DEFAULT_CARD_THEME } from "@/domain/loyalty/branding";
import { FIRST_RULE_REASON, fewerStampsWarning, isFirstRule } from "@/domain/loyalty/campaign";
import { RPC_ERROR_MESSAGES, rpcErrorMessage } from "@/domain/loyalty/messages";
import { describeBalance } from "@/domain/loyalty/stamps";
import { invitationMessage } from "@/domain/staff/invitation";
import { type Subscription, SUBSCRIPTION_STATES, ownerNotice, relevantDates, stagesAhead } from "@/domain/subscription/subscription";
import { LOGO_MAX_BYTES, LOGO_MAX_PIXELS, LOGO_SIDE, LOGO_TYPE_MESSAGE, fitLogo, needsShrinking, prepareLogo } from "@/lib/images/shrink";

/** Regresiones de los hallazgos de las 50 pruebas (QA-02 a QA-27). */
const latest = vi.fn();
const rpc = vi.fn(async (name: string, args: Record<string, unknown>) => { void name; void args; return { data: { ok: true }, error: null }; });
const access = { value: "closed" };
const role = { value: "owner" };
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {}, replace() {} }), redirect: (to: string) => { throw new Error(`redirect ${to}`); }, notFound: () => { throw new Error("404"); } }));
const walletDesign = vi.fn();
vi.mock("@/lib/wallet/sync", () => ({ syncWalletAfterResponse: () => undefined, refreshWalletDesignAfterResponse: (id: string) => walletDesign(id) }));
vi.mock("@/app/tarjeta/actions", () => ({ enrollAction: async () => ({ error: null }) }));
vi.mock("@/actions/bar", () => ({}));
vi.mock("@/actions/staff-login", () => ({}));
vi.mock("@/actions/card-theme", () => ({ saveCardTheme: async () => ({ ok: false, message: "" }) }));
vi.mock("@/lib/supabase/proxy", () => ({ updateSession: async () => { throw new Error("no debía llegar"); } }));
vi.mock("@/lib/staff/session", () => ({
  getStaffSession: async () => ({ status: "staff", membership: { role: role.value, business_id: "b", access: "full" } }),
  requireStaffWithBranch: async () => ({ membership: { role: "barista", access: access.value }, activeBranch: { id: "s", name: "Centro" } }),
}));
vi.mock("@/lib/supabase/server", () => {
  const query = { select: () => query, eq: () => query, order: () => query, limit: () => query, maybeSingle: async () => ({ data: latest() }) };
  return { createSupabaseServerClient: async () => ({ rpc, from: () => query }) };
});

const { publishCampaignAction, reverseEventAction, inviteStaffAction } = await import("@/actions/management");
const { default: BarPage } = await import("@/app/(personal)/barra/page");
const { CampaignForm } = await import("@/app/(personal)/negocio/programa/CampaignForm");
const { CardThemeForm } = await import("@/app/(personal)/negocio/programa/CardThemeForm");
const { LoginForm } = await import("@/app/entrar/LoginForm");
const { PassportCard } = await import("@/components/loyalty/PassportCard");
const { MAX_ACTION_BYTES, proxy } = await import("@/proxy");

const read = (path: string) => readFileSync(path, "utf8");
const form = (values: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(values)) f.set(k, v); return f; };
const idle = { ok: false, message: null };
beforeEach(() => { vi.clearAllMocks(); access.value = "closed"; role.value = "owner"; });

describe("QA-02: logotipo pesado", () => {
  test("se reduce lo que no cabe, sin deformar ni ampliar", () => {
    expect(needsShrinking(LOGO_MAX_BYTES, 100, 100)).toBe(false);
    expect(needsShrinking(LOGO_MAX_BYTES + 1, 100, 100)).toBe(true);
    expect(needsShrinking(10, LOGO_MAX_PIXELS, 2)).toBe(true);
    expect(fitLogo(4000, 3000)).toEqual({ width: 660, height: 495 });
    expect(fitLogo(3000, 1)).toEqual({ width: 660, height: 1 });
    expect(fitLogo(200, 100)).toEqual({ width: 200, height: 100 });
    // Un PNG a este tamaño cabe en el límite aunque no se comprima nada.
    expect(LOGO_SIDE * LOGO_SIDE * 4).toBeLessThan(LOGO_MAX_BYTES);
  });
  test("los límites del navegador son los del servidor", () => {
    const server = read("src/lib/images/sanitize.ts");
    expect(server).toContain("MAX_IMAGE_BYTES = 2 * 1024 * 1024");
    expect(server).toContain("MAX_IMAGE_PIXELS = 25_000_000");
    expect(server).toContain(`LOGO_SIZE = ${LOGO_SIDE}`);
  });
  test("un archivo que no es imagen se rechaza con su motivo", async () => {
    expect(await prepareLogo(new File(["x"], "a.pdf", { type: "application/pdf" }))).toEqual({ ok: false, message: LOGO_TYPE_MESSAGE });
  });
  test("un envío que Next cortaría recibe 413 y un mensaje, no un 500", async () => {
    const response = await proxy(new NextRequest("http://localhost/negocio/programa", { method: "POST", headers: { "next-action": "x", "content-length": String(MAX_ACTION_BYTES + 1) } }));
    expect(response.status).toBe(413);
    expect(response.headers.get("content-type")).toBe("text/plain");
    expect(await response.text()).toContain("2 MB");
    expect(read("next.config.mjs")).toContain('bodySizeLimit: "3mb"');
  });
});

describe("QA-03: textos de la marca", () => {
  const base = { name: "Sol", headline: "", description: "", cta: "", terms: "", privacyResponsible: "", privacyAddress: "", privacyEmail: "" };
  const error = (change: Partial<typeof base>) => businessBrandSchema.safeParse({ ...base, ...change }).error?.issues[0].message;
  test("los saltos de la descripción pasan a espacios; los de las condiciones se quedan", () => {
    const parsed = businessBrandSchema.parse({ ...base, description: " Café de olla.\r\n\r\nAbrimos a las 7.\t ", terms: "Uno.\r\nDos." });
    expect(parsed.description).toBe("Café de olla. Abrimos a las 7.");
    expect(parsed.terms).toBe("Uno.\nDos.");
  });
  test("cada error dice su causa", () => {
    expect(error({ description: "<b>" })).toContain("signos < y >");
    expect(error({ description: "a\u0007b" })).toContain("no se ve");
    expect(error({ description: "a\u0007b" })).not.toContain("<");
    expect(error({ headline: "x".repeat(81) })).toContain("máximo 80");
  });
});

describe("QA-04 y QA-21: estado y pago cuentan lo mismo", () => {
  const T = "2027-01-20T18:00:00Z", END = "2027-02-20T18:00:00Z", CLOSED = "2027-04-20T18:00:00Z";
  const NOW = Date.parse("2027-01-10T18:00:00Z");
  const sub = (change: Partial<Subscription>): Subscription => ({ state: "active", access: "full", trial_ends_at: T, current_period_end: END, grace_from: null, redeem_from: null, closed_from: null, ...change });
  const cancelled = sub({ state: "cancel_scheduled", redeem_from: END, closed_from: CLOSED });
  const REMOTE: BillingStatus["remote_status"][] = ["trialing", "active", "past_due", "unpaid", "paused", "incomplete", "incomplete_expired", "canceled", null];
  const say = (remote_status: BillingStatus["remote_status"], s: Subscription) => contractExplanation({ remote_status, first_charge_at: null }, s);

  test("cancelación programada: no habrá más cobros y hasta cuándo funciona, también en la prueba", () => {
    for (const remote of ["active", "trialing"] as const) {
      expect(say(remote, cancelled)).toMatch(/no habrá (más cobros|ningún cobro)/);
      expect(say(remote, cancelled)).toContain("20 feb 2027");
    }
    expect(say("trialing", cancelled)).toContain("durante tu prueba");
    expect(ownerNotice(cancelled, NOW)?.detail).toContain("No habrá más cobros");
  });
  test("ninguna combinación promete renovar a quien canceló, terminó o está suspendido", () => {
    const paused = ["redeem_only", "closed"] as const;
    for (const remote of REMOTE) {
      for (const s of [cancelled, ...paused.map((a) => sub({ state: a, access: a, redeem_from: T, closed_from: CLOSED })), ...paused.map((a) => sub({ state: "suspended", access: a, redeem_from: T, closed_from: CLOSED }))]) {
        expect(say(remote, s), `${remote} con ${s.state}`).not.toMatch(/se renueva|al corriente y/);
      }
      expect(say(remote, sub({})), `${remote} activa`).not.toContain("terminó");
      expect(contractView({ remote_status: remote }, sub({ state: "suspended", access: "redeem_only" }))).toBe("suspended");
    }
    expect(say("active", sub({}))).toContain("se renueva sola");
    expect(say("active", sub({ state: "redeem_only", access: "redeem_only", redeem_from: T }))).toContain("No habrá más cobros");
  });
  test("sin cancelar no se dice que va a terminar, y en gracia no se dice que está al corriente", () => {
    expect(say("trialing", sub({}))).not.toMatch(/terminar|sin ningún cobro/);
    expect(say("trialing", sub({ state: "courtesy" }))).not.toMatch(/terminar|sin ningún cobro/);
    for (const remote of ["active", "trialing"] as const) expect(contractView({ remote_status: remote }, sub({ state: "grace", access: "grace", grace_from: T, redeem_from: "2027-01-27T18:00:00Z" }))).toBe("unknown");
  });
  test("pago vencido y además cancelada: dice las dos cosas", () => {
    const s = sub({ state: "grace", access: "grace", grace_from: T, redeem_from: END, closed_from: CLOSED });
    expect(say("past_due", s)).toMatch(/No se pudo cobrar.*Además cancelaste.*20 feb 2027/);
    expect(say("past_due", { ...s, redeem_from: "2027-01-27T18:00:00Z" })).not.toContain("cancelaste");
  });
  test("pagada, cortesía y suspendida no hablan de la prueba ni de sus etapas", () => {
    for (const state of ["active", "courtesy", "suspended"] as const) {
      const s = sub({ state, closed_from: state === "suspended" ? CLOSED : null });
      expect(stagesAhead(s)).toBeNull();
      expect(JSON.stringify(relevantDates(s))).not.toContain("prueba");
    }
    expect(relevantDates(sub({ state: "courtesy" }))).toEqual([]);
    expect(stagesAhead(sub({ state: "trial", grace_from: T }))?.title).toContain("prueba");
    expect(stagesAhead(sub({ state: "grace", access: "grace", grace_from: END }))?.title).toContain("pago");
    expect(stagesAhead(cancelled)?.title).toContain("cuando termine");
    for (const state of SUBSCRIPTION_STATES) for (const [, date] of relevantDates(sub({ state }))) expect(date).toBeTruthy();
  });
});

describe("QA-08: invitación y acceso", () => {
  test("el mensaje lleva el enlace de entrada, sin datos en la dirección", () => {
    const text = invitationMessage({ name: "Paco", email: "paco@sol.test", businessName: "Panadería Sol", loginUrl: "https://loyalty.test/entrar" });
    expect(text.match(/https?:\S+/g)).toEqual(["https://loyalty.test/entrar"]);
    for (const part of ["Paco", "Panadería Sol", "paco@sol.test", "Código por correo"]) expect(text).toContain(part);
  });
  test("al crear la invitación devuelve lo necesario para el mensaje", async () => {
    expect(await inviteStaffAction(idle, form({ email: "Paco@Sol.test", displayName: "Paco", role: "owner" }))).toMatchObject({ ok: true, values: { displayName: "Paco", email: "paco@sol.test" } });
  });
  test("la entrada abre en código por correo", () => {
    const page = html(createElement(LoginForm, { next: "/inicio" }));
    expect(page).toMatch(/aria-pressed="true"[^>]*>Código por correo/);
    expect(page).toMatch(/aria-pressed="false"[^>]*>Contraseña/);
    expect(page).not.toContain('type="password"');
  });
});

test("QA-10: ningún formulario con campos usa solo `action`, porque React lo vaciaría al fallar", () => {
  const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? files(join(dir, f.name)) : f.name.endsWith(".tsx") ? [join(dir, f.name)] : []));
  // Se arreglan en otra rama o ya guardan cada campo en su estado (solo texto).
  const known = ["CustomerSearch.tsx", "BirthdayOfferPreferences.tsx", "CreateBusinessForm.tsx", "OwnerInvitation.tsx", "BranchSwitcher.tsx"];
  const bad = files("src").filter((file) => !known.some((name) => file.endsWith(name))).filter((file) =>
    [...read(file).matchAll(/<form [^]*?<\/form>/g)].some(([block]) => {
      const tag = block.slice(0, block.search(/>\s*(\n|<)/));
      return /action=\{/.test(tag) && !/method="get"/.test(tag) && /<(input(?![^>]*type="hidden")|textarea|select|Field)\b|\{field\(/.test(block);
    }));
  expect(bad).toEqual([]);
});

test("QA-12: el correo del código es neutro y su asunto coincide", () => {
  const template = read("supabase/templates/codigo.html");
  expect(template).toContain("Tu código para entrar a Loyalty");
  expect(template).not.toMatch(/tarjeta de fidelidad/i);
  expect(read("supabase/config.toml").match(/^subject = "Tu código para entrar a Loyalty"/gm)).toHaveLength(2);
});

test("QA-18: la duración y la espera que se dicen son las configuradas", () => {
  const config = read("supabase/config.toml");
  expect(Number(config.match(/^otp_expiry = (\d+)/m)?.[1])).toBe(OTP_MINUTES * 60);
  expect(config).toMatch(new RegExp(`\\[auth\\.email\\][^[]*max_frequency = "${RESEND_SECONDS}s"`));
  expect(read("supabase/templates/codigo.html")).toContain(`Caduca en ${OTP_MINUTES} minutos`);
});

describe("QA-13: menos sellos de los que ya se tienen", () => {
  test("nunca «4 de 3»", () => {
    expect(describeBalance(2, 3)).toBe("2 de 3 sellos");
    for (const balance of [3, 4]) expect(describeBalance(balance, 3)).toBe("Completa: tu premio sale en tu próxima visita");
    expect(describeBalance(4, 3, false)).toBe("Completa");
    const change = describeCardChange({ version: 1, stampsBalance: 4, rewardsBalance: 0, stampsRequired: 3, tokenState: "unknown", nextReward: null, lastChange: { kind: "manual_adjustment", stampsAdded: 0, rewardIssued: false, rewardDescription: null } });
    expect(change.detail).toBe("Completa: tu premio sale en tu próxima visita.");
  });
  test("avisa solo cuando se piden menos, sin inventar cuántos clientes", () => {
    expect(fewerStampsWarning(5, "3")).toContain("de 5 a 3");
    for (const typed of ["5", "6", "", "0", "x"]) expect(fewerStampsWarning(5, typed)).toBeNull();
  });
});

describe("QA-14 y QA-16: mensajes según quien lee", () => {
  test("a quien puede ajustar se le dice dónde; al resto, a quién pedirlo", async () => {
    for (const reader of ["owner", "admin"] as const) expect(rpcErrorMessage("requires_manual_review", reader)).toMatch(/en Clientes/);
    for (const reader of ["owner", "admin"] as const) expect(rpcErrorMessage("requires_manual_review", reader)).not.toContain("Pide");
    expect(rpcErrorMessage("requires_manual_review", "manager")).toContain("Pide a administración");
    expect(rpcErrorMessage("subscription_required", "owner")).not.toContain("propietario");
    rpc.mockResolvedValueOnce({ data: { ok: false, code: "requires_manual_review" } as never, error: null });
    const state = await reverseEventAction(idle, form({ eventId: "00000000-0000-4000-8000-000000000001", reason: "Error de captura", purchaseStatus: "voided", idempotencyKey: ["rev", "a".repeat(12)].join("-") }));
    expect(state.message).toContain("en Clientes");
  });
  test("el código rechazado puede ser de otro negocio", () => expect(RPC_ERROR_MESSAGES.token_invalid).toContain("otro negocio"));
});

test("QA-15: la corrección dice qué se quitó o devolvió", () => {
  const entry = (stamps_delta: number, rewards_delta: number): HistoryEntry => ({ id: "x", event_type: "reverse", stamps_delta, rewards_delta, occurred_at: "2027-01-01T00:00:00Z", branch_name: null, reward_value_cap_cents: null });
  expect(describeHistoryEntry(entry(-1, 0)).title).toBe("Se quitó 1 sello");
  expect(describeHistoryEntry(entry(-2, 0)).title).toBe("Se quitaron 2 sellos");
  expect(describeHistoryEntry(entry(0, 1)).title).toBe("Se devolvió 1 recompensa");
  expect(describeHistoryEntry(entry(5, -1)).title).toBe("Se quitó 1 recompensa y se devolvieron 5 sellos");
  // La fecha es la del registro original en hora de México, no la de la corrección ni la de UTC.
  const dated = (reversed_type: HistoryEntry["reversed_type"]) => describeHistoryEntry({ ...entry(-1, 0), reversed_type, reversed_at: "2026-12-31T03:00:00Z" }).detail;
  expect(dated("earn")).toContain("El negocio corrigió tu visita del 30 de diciembre de 2026.");
  expect(dated("redeem")).toContain("corrigió tu canje del 30 de diciembre");
  expect(dated("manual_adjustment")).toContain("corrigió el ajuste del 30 de diciembre");
  // Antes de la migración no llega el dato: no se inventa una fecha.
  expect(describeHistoryEntry(entry(-1, 0)).detail).toContain("corrigió un registro anterior");
});

describe("QA-20: programa cerrado", () => {
  const card = (props: Partial<ComponentProps<typeof PassportCard>>) => html(createElement(PassportCard, { theme: DEFAULT_CARD_THEME, stampsBalance: 1, stampsRequired: 5, rewardsAvailable: 1, rewardDescription: "Un café", ...props }));
  test("la recompensa está guardada, no disponible", () => {
    expect(card({ program: "closed" })).toContain("Recompensa guardada");
    expect(card({ program: "closed" })).not.toMatch(/disponible|por canjear|lista para/);
    expect(card({ program: "redeem_only" })).toContain("disponible");
  });
  test("sin sumar sellos no dice «sigue sumando»", () => {
    expect(card({ rewardsAvailable: 0 })).toContain("Sigue sumando");
    expect(card({ rewardsAvailable: 0, program: "closed" })).not.toContain("Sigue sumando");
  });
  test("el personal no enciende la cámara; en solo canje sí la necesita", async () => {
    expect(html(await BarPage())).toContain("Por ahora no hace falta escanear");
    expect(html(await BarPage())).not.toContain("cámara");
    access.value = "redeem_only";
    expect(html(await BarPage())).toContain("Encender cámara");
  });
});

describe("QA-22 y QA-26: formularios de Programa", () => {
  const current = { campaignId: "c", name: "Mi programa", rewardDescription: "Un corte", rewardConditions: null, stampConditions: null, stampsRequired: 9, stampsPerPurchase: 1, minSecondsBetweenEarns: 600, maxEarnsPerDay: 3 };
  test("en pausa quedan desactivados y remiten a la explicación", () => {
    for (const page of [html(createElement(CampaignForm, { current, locked: true })), html(createElement(CardThemeForm, { initial: DEFAULT_CARD_THEME, context: { rule: null, brand: EMPTY_BRAND, qr: { svg: "data:,", url: "https://ejemplo.test/c/x" } }, locked: true }))]) {
      expect(page).toMatch(/<fieldset[^>]*disabled=""[^>]*aria-describedby="programa-en-pausa"/);
    }
    expect(html(createElement(CampaignForm, { current }))).not.toContain('disabled=""');
  });
  test("la primera regla no pide motivo; las siguientes sí", () => {
    expect(html(createElement(CampaignForm, { current, first: true }))).not.toContain('name="reason"');
    expect(html(createElement(CampaignForm, { current }))).toContain('name="reason"');
    expect(isFirstRule({ version: 1, stamp_conditions: null })).toBe(true);
    expect(isFirstRule({ version: 1, stamp_conditions: "Cortes" })).toBe(false);
    expect(isFirstRule({ version: 2, stamp_conditions: null })).toBe(false);
  });
  const rule = { campaignId: "00000000-0000-4000-8000-000000000001", name: "Mi programa", rewardDescription: "Un corte", stampsRequired: "5", stampsPerPurchase: "1", stampConditions: "Cortes", rewardConditions: "", minMinutesBetweenEarns: "0", maxEarnsPerDay: "3" };
  test("el servidor comprueba que es la primera antes de poner el texto fijo", async () => {
    latest.mockReturnValue({ version: 1, stamp_conditions: null });
    expect(await publishCampaignAction(idle, form(rule))).toMatchObject({ ok: true });
    expect(rpc.mock.calls[0][1]).toMatchObject({ p_reason: FIRST_RULE_REASON });
    latest.mockReturnValue({ version: 4, stamp_conditions: "Cortes" });
    expect(await publishCampaignAction(idle, form(rule))).toMatchObject({ ok: false, fieldErrors: { reason: expect.any(String) } });
    expect(rpc).toHaveBeenCalledTimes(1);
    // ADR-048: solo la regla que sí se publicó actualiza la clase de Google Wallet del negocio.
    expect(walletDesign.mock.calls).toEqual([["b"]]);
  });
});

test("QA-23: los mensajes de las acciones no hablan de la base, el servidor ni las migraciones", () => {
  const files = ["src/actions", "src/app/tarjeta"].flatMap((dir) => readdirSync(dir).filter((f) => /\.ts$/.test(f) && !/test|platform/.test(f)).map((f) => join(dir, f)))
    .concat("src/domain/loyalty/messages.ts", "src/lib/images/storage.ts", "src/lib/images/sanitize.ts", "src/lib/auth-errors.ts");
  for (const file of files) {
    const texts = [...read(file).matchAll(/(?:message|error|title|unavailable|text): ["`]([^"`]+)["`]|return ["`]([A-ZÁÉÍÓÚ][^"`]+)["`]/g)].map((m) => m[1] ?? m[2]);
    expect(texts.filter((t) => /servidor|migraci|base de datos|\bla base\b|supabase|storage|\bRPC\b|entorno/i.test(t)), file).toEqual([]);
  }
});
