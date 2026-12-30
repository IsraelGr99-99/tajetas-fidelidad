import { beforeEach, describe, expect, test, vi } from "vitest";

/** Barrera del panel en el servidor: la usan todas las páginas y acciones de /plataforma. */
const state = { configured: true, sub: "u1" as string | null, rpc: { data: null as unknown, error: null as unknown }, path: "/plataforma/nuevo" };

vi.mock("server-only", () => ({}));
vi.mock("react", async (original) => ({ ...(await original<typeof import("react")>()), cache: (fn: unknown) => fn }));
vi.mock("next/headers", () => ({ headers: async () => ({ get: () => state.path }) }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => { throw new Error(`redirect:${url}`); },
  notFound: () => { throw new Error("404"); },
}));
const rpc = vi.fn(async () => state.rpc);
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => state.configured
    ? { auth: { getClaims: async () => ({ data: state.sub ? { claims: { sub: state.sub, email: "a@b.test", user_metadata: { platform_admin: true } } } : null }) }, rpc }
    : null,
}));

const { isPlatformAdmin, requirePlatformAdmin } = await import("./session");
const { createBusinessAction, setEnrollmentAction } = await import("@/actions/platform");
const context = (is_admin: boolean, mfa_pending = false, mfa_enrolled = true) => ({ data: { ok: true, is_admin, mfa_pending, mfa_enrolled }, error: null });

beforeEach(() => {
  Object.assign(state, { configured: true, sub: "u1", rpc: context(true), path: "/plataforma/nuevo" });
  rpc.mockClear();
});

describe("requirePlatformAdmin", () => {
  test("administrador con segundo paso: pasa", async () => {
    await expect(requirePlatformAdmin()).resolves.toMatchObject({ userId: "u1", mfaPending: false });
  });
  test("sin sesión o sin Supabase: al login, conservando el destino", async () => {
    state.sub = null;
    await expect(requirePlatformAdmin()).rejects.toThrow("redirect:/entrar?siguiente=%2Fplataforma%2Fnuevo");
    state.configured = false;
    await expect(requirePlatformAdmin()).rejects.toThrow("redirect:/entrar");
  });
  test("quien no administra recibe 404 aunque sus metadatos digan lo contrario", async () => {
    state.rpc = context(false);
    await expect(requirePlatformAdmin()).rejects.toThrow("404");
    await expect(requirePlatformAdmin({ allowPendingSecondFactor: true })).rejects.toThrow("404");
    expect(await isPlatformAdmin()).toBe(false);
  });
  test("sin segundo paso va a la verificación del panel, que sí puede abrir", async () => {
    state.rpc = context(true, true, false);
    await expect(requirePlatformAdmin()).rejects.toThrow("redirect:/plataforma/verificacion?siguiente=%2Fplataforma%2Fnuevo");
    await expect(requirePlatformAdmin({ allowPendingSecondFactor: true })).resolves.toMatchObject({ mfaPending: true, mfaEnrolled: false });
  });
  test("si la consulta falla, el panel no abre y el acceso del personal no se rompe", async () => {
    state.rpc = { data: null, error: { code: "PGRST202" } };
    await expect(requirePlatformAdmin()).rejects.toThrow("get_platform_context falló");
    expect(await isPlatformAdmin()).toBe(false);
  });
});

test("las acciones por POST directo no llaman ninguna RPC del panel si no es administrador", async () => {
  state.rpc = context(false);
  const form = new FormData();
  form.set("businessId", "00000000-0000-4000-8000-000000000001");
  form.set("open", "true");
  form.set("legalReviewed", "on");
  for (const action of [createBusinessAction, setEnrollmentAction]) await expect(action({ ok: false, message: null }, form)).rejects.toThrow("404");
  expect(rpc.mock.calls.map((call) => (call as unknown[])[0])).toEqual(["get_platform_context", "get_platform_context"]);
});
