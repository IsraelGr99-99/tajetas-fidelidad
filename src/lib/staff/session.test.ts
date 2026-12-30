import { beforeEach, expect, test, vi } from "vitest";

/**
 * Primer ingreso de una persona invitada: el navegador lanza varias peticiones a la vez y solo
 * una acepta la invitación. Las demás reciben `claimed: 0`, pero ya hay membresía que leer.
 */
const membership = {
  staff_member_id: "00000000-0000-4000-8000-0000000000a1", display_name: "Ana", role: "owner", mfa_pending: true, mfa_enrolled: false,
  business_id: "00000000-0000-4000-8000-000000000001", business_slug: "sol", business_name: "Sol", is_demo: false, branches: [],
};
const state = { memberships: [[]] as unknown[][], claimed: 0 };
const rpc = vi.fn(async (name: string) => name === "claim_staff_invitations"
  ? { data: { ok: true, claimed: state.claimed }, error: null }
  : { data: { ok: true, memberships: state.memberships.length > 1 ? state.memberships.shift() : state.memberships[0] }, error: null });

vi.mock("server-only", () => ({}));
vi.mock("react", async (original) => ({ ...(await original<typeof import("react")>()), cache: (fn: unknown) => fn }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined }) }));
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({ auth: { getClaims: async () => ({ data: { claims: { sub: "u1", email: "ana@correo.test" } } }) }, rpc }),
}));

const { getStaffSession } = await import("./session");
beforeEach(() => rpc.mockClear());

test("si otra petición simultánea aceptó la invitación, esta también entra", async () => {
  Object.assign(state, { memberships: [[], [membership]], claimed: 0 });
  await expect(getStaffSession()).resolves.toMatchObject({ status: "staff", membership: { business_slug: "sol" } });
});

test("sin invitación ni membresía, sigue sin acceso", async () => {
  Object.assign(state, { memberships: [[]], claimed: 0 });
  await expect(getStaffSession()).resolves.toMatchObject({ status: "no_access" });
});
