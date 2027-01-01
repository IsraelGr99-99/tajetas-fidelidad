import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { codeResult, deviceName, sixDigits, verifyAnyDevice } from "@/domain/auth/devices";
import { UNCONFIGURED_PROFILE } from "@/domain/customer/business-profile";
import { type PublicBusiness, inkOnPaper, parsePublicRule, sampleBalance } from "@/domain/customer/public-rule";
import { DEFAULT_CARD_THEME, contrastRatio } from "@/domain/loyalty/branding";
import { describeAvailable, describeEarnLimit } from "@/domain/loyalty/stamps";

/** ADR-045: pantallas y servidor de las reparaciones de QA. Las reglas de la base están en tests/db/reparaciones-qa.test.ts. */
const h = vi.hoisted(() => ({ supabase: null as unknown, admin: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/actions/bar", () => ({}));
vi.mock("@/actions/management", () => ({ adjustStampsAction: async () => ({ ok: false, message: null }) }));
vi.mock("@/app/tarjeta/actions", () => ({ updateBirthdayOfferAction: async () => ({ error: null, success: null }) }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient: async () => h.supabase }));
vi.mock("@/lib/supabase/admin", () => ({ createSupabaseAdminClient: () => h.admin }));
vi.mock("@/lib/platform/session", () => ({ requirePlatformAdmin: async () => ({ status: "admin" }) }));
vi.mock("@/lib/billing/checkout", () => ({}));
vi.mock("@/lib/billing/deps", () => ({}));
vi.mock("@/lib/billing/sync", () => ({}));
vi.mock("@/lib/business-qr", () => ({ businessQr: async () => ({ url: "https://ejemplo.test/c/x", svg: "data:,", png: "data:,", local: false }) }));

const kept = vi.hoisted(() => vi.fn(() => ({})));
vi.mock("@/components/ui/useKeptForm", () => ({ useKeptForm: kept }));

const { removeDeviceAction } = await import("@/actions/devices");
const { findBusinessByOwnerAction, resetSecondFactorAction } = await import("@/actions/platform");
const { BarFlow } = await import("@/app/(personal)/barra/BarFlow");
const { AdjustForm } = await import("@/app/(personal)/negocio/clientes/CustomerSearch");
const { BirthdayOfferPreferences } = await import("@/components/customer/BirthdayOfferPreferences");
const { ProgramIntro } = await import("@/components/customer/ProgramIntro");
const { BusinessPoster } = await import("@/components/business/BusinessQr");
const { AccessRecovery } = await import("@/components/platform/AccessRecovery");
const html = (node: ReactNode) => renderToStaticMarkup(node);
const prev = { ok: false, message: null };
const form = (values: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(values)) f.set(k, v); return f; };

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";

describe("QA-01: dispositivos", () => {
  const client = (ids: string[], accepts: Record<string, string>, level = "aal2") => {
    const calls: string[] = [];
    return { calls, auth: { mfa: {
      getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: level } }),
      listFactors: async () => ({ data: { totp: ids.map((id) => ({ id })) }, error: null }),
      challengeAndVerify: async ({ factorId, code }: { factorId: string; code: string }) => { calls.push(`verifica ${factorId}`); return { error: accepts[factorId] === code ? null : { code: "mfa_verification_failed", status: 422 } }; },
      unenroll: async ({ factorId }: { factorId: string }) => { calls.push(`quita ${factorId}`); return { error: null }; },
    }, signOut: async ({ scope }: { scope: string }) => { calls.push(`cierra ${scope}`); return { error: null }; } } };
  };

  test("en el reto sirve cualquiera de los dispositivos", async () => {
    expect(await verifyAnyDevice(client([A, B], { [B]: "123456" }), "123456")).toBe("ok");
    expect(await verifyAnyDevice(client([A, B], {}), "123456")).toBe("wrong_code");
    expect(await verifyAnyDevice(client([], {}), "123456")).toBe("no_device");
  });

  test("distingue código malo, demasiados intentos y sesión cerrada", () => {
    expect(codeResult({ code: "over_request_rate_limit", status: 429 })).toBe("rate_limited");
    expect(codeResult({ code: "session_not_found", status: 403 })).toBe("session_ended");
    expect(codeResult({ name: "AuthSessionMissingError" })).toBe("session_ended");
    expect(codeResult({ status: 500 })).toBe("unavailable");
    expect(sixDigits(" 123 456 ")).toBe("123456");
    expect(sixDigits("12345")).toBeNull();
    expect(deviceName("Loyalty 2026-10-24")).toBe("Tu app de verificación");
    expect(deviceName("Tableta")).toBe("Tableta");
  });

  test("quitar exige aal2, dos dispositivos y un código del que se conserva", async () => {
    const run = (c: ReturnType<typeof client>, code = "123456") => { h.supabase = c; return removeDeviceAction(prev, form({ deviceId: A, code })); };
    const one = client([A], { [A]: "123456" });
    expect(await run(one)).toMatchObject({ ok: false, message: expect.stringContaining("único") });
    const low = client([A, B], { [B]: "123456" }, "aal1");
    expect(await run(low)).toMatchObject({ ok: false });
    // El código del que se va a quitar no vale: puede ser justo el robado.
    const own = client([A, B], { [A]: "123456" });
    expect(await run(own)).toMatchObject({ ok: false });
    for (const c of [one, low, own]) expect(c.calls.some((call) => call.startsWith("quita"))).toBe(false);
    const good = client([A, B], { [B]: "123456" });
    expect(await run(good)).toMatchObject({ ok: true });
    expect(good.calls).toEqual([`verifica ${B}`, `quita ${A}`, "cierra others"]);
  });
});

describe("QA-01: recuperación desde el panel", () => {
  let calls: string[];
  beforeEach(() => { calls = []; });
  const setup = (opts: { code?: string; begin?: unknown; sessions?: boolean; remove?: string; finish?: boolean } = {}) => {
    h.supabase = { rpc: async (fn: string) => { calls.push(fn); return { data: opts.code ? { ok: false, code: opts.code } : { ok: true, reset_id: A }, error: null }; } };
    h.admin = {
      rpc: async (fn: string, args: Record<string, unknown>) => {
        calls.push(fn === "mfa_reset_finish" ? `${fn}:${args.p_failed_step}` : fn);
        if (fn === "mfa_reset_begin") return { data: opts.begin ?? { ok: true, user_id: B }, error: null };
        return opts.finish === false ? { data: null, error: {} } : { data: { ok: true }, error: null };
      },
      auth: { admin: {
        updateUserById: async (id: string) => { calls.push(`sesiones ${id}`); return { error: opts.sessions === false ? {} : null }; },
        mfa: {
          listFactors: async () => ({ data: { factors: [{ id: "f1" }, { id: "f2" }] }, error: null }),
          deleteFactor: async ({ id }: { id: string }) => { calls.push(`borra ${id}`); return { error: opts.remove ? { code: opts.remove } : null }; },
        },
      } },
    };
    return resetSecondFactorAction(prev, form({ businessId: A, staffMemberId: B, reason: "Llamó y confirmó", legalReviewed: "on" }));
  };

  test("sin autorización de la base no se toca Auth", async () => {
    expect(await setup({ code: "mfa_required" })).toMatchObject({ ok: false });
    expect(calls).toEqual(["platform_authorize_mfa_reset"]);
    calls = [];
    expect(await setup({ begin: { ok: false, code: "invalid_state" } })).toMatchObject({ ok: false });
    expect(calls).toEqual(["platform_authorize_mfa_reset", "mfa_reset_begin"]);
  });

  test("cierra primero las sesiones, después quita los dispositivos, y anota el resultado", async () => {
    expect(await setup()).toMatchObject({ ok: true });
    expect(calls).toEqual(["platform_authorize_mfa_reset", "mfa_reset_begin", `sesiones ${B}`, "borra f1", "borra f2", "mfa_reset_finish:null"]);
  });

  test("un fallo a medias queda anotado con su paso y se dice que se repita", async () => {
    expect(await setup({ sessions: false })).toMatchObject({ ok: false, message: expect.stringContaining("Repítela") });
    expect(calls.at(-1)).toBe("mfa_reset_finish:close_sessions");
    expect(calls.some((c) => c.startsWith("borra"))).toBe(false);
    calls = [];
    expect(await setup({ remove: "unexpected_failure" })).toMatchObject({ ok: false });
    expect(calls.at(-1)).toBe("mfa_reset_finish:remove_devices");
    // Repetir cuando el dispositivo ya no está cuenta como hecho.
    expect(await setup({ remove: "mfa_factor_not_found" })).toMatchObject({ ok: true });
    expect(await setup({ finish: false })).toMatchObject({ ok: true, message: expect.stringContaining("no se pudo anotar") });
  });

  test("la lista no ofrece quitar el paso propio ni el de otro administrador, y sí repetir lo que quedó a medias", () => {
    const person = { staff_member_id: A, display_name: "Ana", role: "owner" as const, email: "ana@correo.test", devices: 1, blocked: null, other_businesses: [], last_reset: null };
    const list = (p: object) => html(createElement(AccessRecovery, { businessId: B, people: [{ ...person, ...p }] }));
    expect(list({})).toContain("Perdió su teléfono");
    for (const blocked of ["self", "platform_admin"]) expect(list({ blocked })).not.toContain("<button");
    expect(list({ devices: 0 })).not.toContain("<button");
    for (const status of ["running", "failed"]) expect(list({ devices: 0, last_reset: { status, failed_step: null, at: "2027-01-01T00:00:00Z" } })).toContain("Repetir la recuperación");
  });
});

describe("QA-05: regla vigente en la página y el cartel", () => {
  const profile = (over: Partial<PublicBusiness> = {}): PublicBusiness => ({ ...UNCONFIGURED_PROFILE, configured: true, enrollmentOpen: true, rule: { stampsRequired: 8, reward: "Un corte <gratis>" }, ...over });

  test("la página promete la regla y la tarjeta de ejemplo tiene el número real de sellos", () => {
    const page = html(createElement(ProgramIntro, { profile: profile(), accessHref: "/x" }));
    expect(page).toContain("Junta 8 sellos y gana: Un corte &lt;gratis&gt;");
    expect(page).toContain("3 de 8 sellos");
    expect(page.match(/aspect-square/g)).toHaveLength(8);
  });

  test("sin programa activo no hay promesa ni tarjeta de ejemplo", async () => {
    const page = html(createElement(ProgramIntro, { profile: profile({ rule: null }), accessHref: "/x" }));
    expect(page).not.toMatch(/Junta|de ejemplo|Tu recompensa|aspect-square/);
    const poster = html(await BusinessPoster({ slug: "x", profile: profile({ rule: null }), backHref: "/" }));
    expect(poster).not.toMatch(/Junta|guarda tu tarjeta de sellos/);
    expect(poster).toContain("No hay un programa activo");
  });

  test("el cartel lleva regla, sellos, logotipo y color legible sobre papel", async () => {
    const theme = { ...DEFAULT_CARD_THEME, businessName: "Barbería Sol", background: "#fff3b0", secondary: "#7a1f3d", text: "#000000", logoUrl: "https://logos.test/l.png" };
    const poster = html(await BusinessPoster({ slug: "x", profile: profile({ theme }), backHref: "/" }));
    expect(poster).toContain("Junta 8 sellos y gana");
    expect(poster.match(/<span[^>]*rounded-full/g)).toHaveLength(8);
    expect(poster).toContain(theme.logoUrl);
    expect(poster).toContain("border-color:#7a1f3d");
    for (const [background, secondary] of [["#fff3b0", "#7a1f3d"], ["#ffffff", "#ffff00"], ["#172b4d", "#f6bb54"]]) expect(contrastRatio(inkOnPaper({ background, secondary }), "#ffffff")).toBeGreaterThanOrEqual(4.5);
  });

  test("una regla ausente o rara no se inventa", () => {
    for (const value of [undefined, null, {}, { stamps_required: 0, reward_description: "X" }, { stamps_required: 5, reward_description: " " }]) expect(parsePublicRule(value)).toBeNull();
    expect([1, 2, 5, 50].map(sampleBalance)).toEqual([0, 1, 2, 3]);
  });
});

describe("QA-09: cumpleaños", () => {
  const prefs = (props: object) => html(createElement(BirthdayOfferPreferences, { optedIn: true, month: 3, day: 14, businessSlug: "x", ...props }));
  test("el texto dice qué verá el personal; quien aceptó el anterior debe aceptar de nuevo", () => {
    expect(prefs({})).toContain("Cumple años este mes");
    expect(prefs({})).toContain("checked");
    const renew = prefs({ needsRenewal: true });
    expect(renew).toContain("Cambió lo que autorizas");
    expect(renew).not.toContain('checked=""');
  });
});

describe("QA-10 y QA-19", () => {
  test("ajuste y cumpleaños envían con `useKeptForm`: un error no vacía lo escrito", () => {
    kept.mockClear();
    html(createElement(AdjustForm, { cardId: A }));
    html(createElement(BirthdayOfferPreferences, { optedIn: true, month: 3, day: 14, businessSlug: "x" }));
    expect(kept).toHaveBeenCalledTimes(2);
  });
  test("el correo del dueño se busca por POST; uno incompleto no llega a la base", async () => {
    const seen: unknown[] = [];
    h.supabase = { rpc: async (_: string, args: unknown) => { seen.push(args); return { data: { ok: true, total: 0, businesses: [] }, error: null }; } };
    expect(await findBusinessByOwnerAction(form({ q: "ab@" }))).toMatchObject({ ok: false });
    expect(seen).toHaveLength(0);
    expect(await findBusinessByOwnerAction(form({ q: "ana@correo.test", estado: "trial" }))).toEqual({ ok: true, total: 0, businesses: [] });
    expect(seen).toEqual([expect.objectContaining({ p_search: "ana@correo.test", p_state: "trial" })]);
  });
});

describe("QA-17: espera y máximo en la barra", () => {
  const limit = { maxPerDay: 3, earnedToday: 1, blocked: null, retryAfterSeconds: 0 };
  const claim = {
    ok: true as const, purpose: "identify" as const, hold: "h", holdExpiresAt: "2999-01-01T00:00:00Z", displayName: "Ana", contactMasked: null, stampsBalance: 2, rewardsBalance: 0,
    stampsRequired: 9, rewardDescription: "Un corte", rewardConditions: null, stampConditions: "Cortes", pendingRewards: [], earnPreview: [{ stampsAdded: 1, rewardIssued: false, stampsBalance: 3 }], earnLimit: limit,
  };
  const bar = (over: object) => html(createElement(BarFlow, { branchName: "Centro", theme: DEFAULT_CARD_THEME, initialClaim: { ...claim, ...over } as Parameters<typeof BarFlow>[0]["initialClaim"] }));
  const disabled = (page: string) => /<button[^>]*disabled=""[^>]*>Sumar 1 sello/.test(page);

  test("en espera o con el máximo del día «Sumar» está desactivado y dice desde cuándo", () => {
    expect(disabled(bar({}))).toBe(false);
    const soon = bar({ earnLimit: { ...limit, blocked: "too_soon", retryAfterSeconds: 300, availableAt: new Date(Date.now() + 300_000).toISOString(), availableInSeconds: 300 } });
    expect(disabled(soon)).toBe(true);
    expect(soon).toMatch(/Podrá sumar otra vez desde/);
    // Con una base anterior a la migración no se inventa la hora, pero sigue desactivado.
    expect(disabled(bar({ earnLimit: { ...limit, blocked: "daily_limit" } }))).toBe(true);
    // Cumplida la espera se habilita.
    expect(disabled(bar({ earnLimit: { ...limit, blocked: "too_soon", availableInSeconds: 0 } }))).toBe(false);
  });

  test("con una regla que bajó de sellos nunca dice «4 de 3»", () => {
    const page = bar({ stampsBalance: 4, stampsRequired: 3 });
    expect(page).toContain("Completa: su premio sale en su próxima visita");
    expect(page).not.toMatch(/4 de 3/);
    expect(bar({})).toContain("2 de 9 sellos");
  });

  test("el canje sigue disponible aunque no pueda sumar", () => {
    const page = bar({ purpose: "redeem", rewardsBalance: 1, earnLimit: { ...limit, blocked: "daily_limit" } });
    expect(page).toMatch(/<button(?![^>]*disabled="")[^>]*>Entregar recompensa/);
  });

  test("la hora se redondea hacia arriba y distingue mañana", () => {
    const now = Date.parse("2027-01-05T20:00:10Z"); // 14:00:10 en Ciudad de México
    expect(describeAvailable(now + 60_000, now)).toMatch(/^desde las 2:02/);
    expect(describeAvailable(Date.parse("2027-01-06T06:00:00Z"), now)).toMatch(/^desde mañana a las 12:00/);
    expect(describeAvailable(Date.parse("2027-01-08T19:00:00Z"), now)).toMatch(/viernes.*8 de enero a la 1:00/);
    expect(describeEarnLimit({ ...limit, blocked: "daily_limit", availableAt: "2027-01-06T06:00:00Z" }, now)).toMatch(/máximo de 3 visitas con sello por día\. Podrá sumar otra vez desde mañana a las 12:00.a\.m\.$/);
  });

  test("el aviso de cumpleaños sale solo si la base lo dice", () => {
    expect(bar({ birthdayThisMonth: true })).toContain("Cumple años este mes");
    expect(bar({ birthdayThisMonth: false })).not.toContain("Cumple años");
  });
});
