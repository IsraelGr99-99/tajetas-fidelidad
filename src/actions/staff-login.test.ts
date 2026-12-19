import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

/**
 * H-19: `checkStaffCodeAction` en producción falla cerrado si no hay IP de confianza,
 * en lugar de mandar a todos al cubo `desconocido` del límite por dispositivo.
 */
const requestHeaders = new Map<string, string>();
const rpc = vi.fn(async () => ({ data: { ok: true, eligible: false }, error: null }));

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => ({ get: (name: string) => requestHeaders.get(name) ?? null }) }));
vi.mock("@/lib/supabase/admin", () => ({ createSupabaseAdminClient: () => ({ rpc }) }));

const { checkStaffCodeAction } = await import("./staff-login");
const hashOf = (ip: string) => createHash("sha256").update(`staff-otp:${ip}`).digest("hex");

beforeEach(() => {
  requestHeaders.clear();
  rpc.mockClear();
  vi.stubEnv("CI", "");
  vi.stubEnv("E2E", "");
  vi.stubEnv("TRUSTED_IP_HEADER", "");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("checkStaffCodeAction y la IP de confianza", () => {
  test("en producción sin TRUSTED_IP_HEADER rechaza con mensaje genérico y no consulta la base", async () => {
    vi.stubEnv("NODE_ENV", "production");
    requestHeaders.set("x-vercel-forwarded-for", "203.0.113.7");
    const result = await checkStaffCodeAction("ana@correo.test");
    expect(result).toEqual({ ok: false, message: "No pudimos procesar la solicitud. Intenta de nuevo más tarde." });
    expect(rpc).not.toHaveBeenCalled();
  });

  test("en producción sin la cabecera rechaza en lugar de usar el cubo compartido", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("TRUSTED_IP_HEADER", "cf-connecting-ip");
    const result = await checkStaffCodeAction("ana@correo.test");
    expect(result.ok).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
  });

  test("en producción con la cabecera configurada limita por la IP real", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("TRUSTED_IP_HEADER", "cf-connecting-ip");
    requestHeaders.set("cf-connecting-ip", "203.0.113.7");
    requestHeaders.set("x-forwarded-for", "198.51.100.1");
    expect(await checkStaffCodeAction("ana@correo.test")).toEqual({ ok: true, eligible: false });
    expect(rpc).toHaveBeenCalledWith("request_staff_login_code", { p_email: "ana@correo.test", p_client_hash: hashOf("203.0.113.7") });
  });

  test("en e2e sigue funcionando sin proxy delante", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("E2E", "true");
    expect(await checkStaffCodeAction("ana@correo.test")).toEqual({ ok: true, eligible: false });
    expect(rpc).toHaveBeenCalledWith("request_staff_login_code", { p_email: "ana@correo.test", p_client_hash: hashOf("desconocido") });
  });
});
