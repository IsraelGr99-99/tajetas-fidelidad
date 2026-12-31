import { beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("server-only", () => ({}));
// `cache` de React solo memoriza dentro de una petición; aquí cada prueba consulta de nuevo.
vi.mock("react", async (original) => ({ ...(await original<typeof import("react")>()), cache: (fn: unknown) => fn }));
const createClient = vi.fn();
vi.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient: () => createClient() }));
const { getSignupStatus, getSignupStep } = await import("./signup");

const abortSignal = vi.fn();
const rpc = vi.fn();
const getClaims = vi.fn();
const getUser = vi.fn();
const id = "00000000-0000-4000-8000-000000000001";
const member = { staff_member_id: id, display_name: "Ana", role: "barista", business_id: id, business_slug: "a", business_name: "Negocio A", is_demo: false, branches: [] };
const user = { email: "ana@correo.test", email_confirmed_at: "2027-01-01T00:00:00Z", factors: [{ status: "verified" }] };

beforeEach(() => {
  vi.clearAllMocks();
  createClient.mockResolvedValue({ rpc, auth: { getClaims, getUser } });
});

describe("interruptor: solo un sí explícito abre", () => {
  test.each([
    [{ data: { ok: true, open: true }, error: null }, "open"],
    [{ data: { ok: true, open: false }, error: null }, "closed"],
    [{ data: { ok: true, open: "true" }, error: null }, "unavailable"],
    [{ data: null, error: null }, "unavailable"],
    [{ data: null, error: { code: "PGRST202" } }, "closed"],
    [{ data: null, error: { code: "57014" } }, "unavailable"],
  ])("%j → %s", async (response, status) => {
    rpc.mockReturnValue({ abortSignal });
    abortSignal.mockResolvedValue(response);
    expect(await getSignupStatus()).toBe(status);
  });
  test("sin red o sin configurar tampoco abre", async () => {
    rpc.mockReturnValue({ abortSignal });
    abortSignal.mockRejectedValue(new Error("red"));
    expect(await getSignupStatus()).toBe("unavailable");
    createClient.mockResolvedValue(null);
    expect(await getSignupStatus()).toBe("not_configured");
  });
});

describe("paso del registro", () => {
  const at = (aal: string, change: object = {}, memberships: object[] = [], pending = false) => {
    getClaims.mockResolvedValue({ data: { claims: { sub: id, aal } } });
    getUser.mockResolvedValue({ data: { user: { ...user, ...change } } });
    rpc.mockResolvedValue({ data: { ok: true, memberships, pending_invitations: pending }, error: null });
    return getSignupStep();
  };
  test("sin sesión o sin correo confirmado: correo", async () => {
    expect(await at("aal2", { email_confirmed_at: null })).toEqual({ step: "email" });
    getClaims.mockResolvedValue({ data: null });
    expect(await getSignupStep()).toEqual({ step: "email" });
  });
  test("el segundo factor es obligatorio: sin inscribir o sin confirmar en esta sesión", async () => {
    expect(await at("aal1", { factors: [] })).toEqual({ step: "second_factor", enrolled: false });
    expect(await at("aal1", { factors: [{ status: "unverified" }] })).toEqual({ step: "second_factor", enrolled: false });
    expect(await at("aal1")).toEqual({ step: "second_factor", enrolled: true });
  });
  test("quien es personal de otro negocio puede registrar el suyo", async () => {
    expect(await at("aal2", {}, [member])).toEqual({ step: "business", email: user.email, invited: false, otherBusinesses: ["Negocio A"] });
    expect(await at("aal2", {}, [], true)).toMatchObject({ step: "business", invited: true });
  });
  test("quien ya usó su prueba no ve el formulario; un dueño en cortesía sin prueba, sí", async () => {
    const subscription = { state: "trial", access: "full", trial_ends_at: "2027-01-20T00:00:00Z", current_period_end: null, grace_from: null, redeem_from: null, closed_from: null };
    expect(await at("aal2", {}, [{ ...member, role: "owner", subscription }])).toEqual({ step: "trial_used", businessName: "Negocio A" });
    expect(await at("aal2", {}, [{ ...member, role: "owner", subscription: { ...subscription, state: "courtesy", trial_ends_at: null } }])).toMatchObject({ step: "business" });
  });
});
