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
  const at = (aal: string, change: object = {}, memberships: object[] = [], pending = false, trialUsed = false) => {
    getClaims.mockResolvedValue({ data: { claims: { sub: id, aal } } });
    getUser.mockResolvedValue({ data: { user: { ...user, ...change } } });
    rpc.mockImplementation(async (name: string) => ({ data: name === "get_my_signup_eligibility" ? { ok: true, trial_used: trialUsed } : { ok: true, memberships, pending_invitations: pending }, error: null }));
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
  test("quien ya usó su prueba lo sabe antes del segundo paso y del formulario; solo se nombra su propio negocio", async () => {
    for (const aal of ["aal1", "aal2"]) {
      expect(await at(aal, {}, [{ ...member, role: "owner" }], false, true)).toEqual({ step: "trial_used", businessName: "Negocio A" });
      expect(await at(aal, { factors: [] }, [member], false, true)).toEqual({ step: "trial_used", businessName: null });
    }
    expect(await at("aal2", {}, [{ ...member, role: "owner" }])).toMatchObject({ step: "business" });
  });
  test("la app publicada antes que la migración sigue; cualquier otro error no se calla", async () => {
    await at("aal1");
    rpc.mockResolvedValueOnce({ data: null, error: { code: "PGRST202" } });
    expect(await getSignupStep()).toEqual({ step: "second_factor", enrolled: true });
    rpc.mockResolvedValueOnce({ data: null, error: { code: "57014" } });
    await expect(getSignupStep()).rejects.toThrow("57014");
  });
});
