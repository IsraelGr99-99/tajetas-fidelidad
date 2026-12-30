import { beforeEach, describe, expect, test, vi } from "vitest";

const rpc = vi.fn();
const session = { status: "staff", activeBranch: { id: "b1" } as { id: string } | null };
const synced = vi.fn();
vi.mock("server-only", () => ({}));
vi.mock("@/lib/staff/session", () => ({ getStaffSession: async () => session }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient: async () => ({ rpc }) }));
vi.mock("@/lib/wallet/sync", () => ({ syncWalletAfterResponse: synced }));
const { addStampAction } = await import("./bar");
const { generateHoldToken } = await import("@/lib/scan-token");

const hold = generateHoldToken();
const input = { hold: hold.token, quantity: 2, idempotencyKey: "earn-12345678" };
const CARD = "00000000-0000-4000-8000-0000000000aa";

beforeEach(() => {
  rpc.mockReset();
  synced.mockReset();
  session.status = "staff";
  session.activeBranch = { id: "b1" };
});

describe("addStampAction", () => {
  test("envía solo sucursal de la sesión, huella del apartado, cantidad y llave", async () => {
    rpc.mockResolvedValue({ data: { ok: true, replayed: false, event_id: "e", card_id: CARD, stamps_added: 2, rewards_issued: 0, stamps_balance: 2, rewards_balance: 0, stamps_required: 9 }, error: null });
    expect(await addStampAction(input)).toEqual({ ok: true, replayed: false, stampsAdded: 2, rewardsIssued: 0, stampsBalance: 2, rewardsBalance: 0, stampsRequired: 9 });
    expect(rpc).toHaveBeenCalledExactlyOnceWith("add_stamp", { p_branch_id: "b1", p_hold_hash: hold.hash, p_quantity: 2, p_idempotency_key: input.idempotencyKey });
    expect(JSON.stringify(rpc.mock.calls)).not.toContain(hold.token);
    expect(synced).toHaveBeenCalledWith(CARD);
  });

  test.each([{ quantity: 0 }, { quantity: -1 }, { quantity: 6 }, { quantity: 1.5 }, { quantity: "2" as unknown as number }, { idempotencyKey: "x" }, { hold: "otro" }])("rechaza %j sin llamar a la base", async (change) => {
    expect((await addStampAction({ ...input, ...change })).ok).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
  });

  test("sin sesión o sin sucursal no llama a la base", async () => {
    session.activeBranch = null;
    expect(await addStampAction(input)).toMatchObject({ code: "no_branch" });
    session.status = "anonymous";
    expect(await addStampAction(input)).toMatchObject({ code: "not_authenticated" });
    expect(rpc).not.toHaveBeenCalled();
  });

  test("distingue un rechazo de una falla de red", async () => {
    rpc.mockResolvedValueOnce({ data: { ok: false, code: "too_soon", retry_after_seconds: 130 }, error: null });
    expect(await addStampAction(input)).toMatchObject({ code: "too_soon", error: expect.stringContaining("3 minutos") });
    rpc.mockResolvedValueOnce({ data: { ok: false, code: "invalid_quantity", max_per_visit: 1 }, error: null });
    expect(await addStampAction(input)).toMatchObject({ code: "invalid_quantity", error: expect.stringContaining("no permite esa cantidad") });
    rpc.mockResolvedValueOnce({ data: null, error: { message: "fetch failed" } });
    expect(await addStampAction(input)).toMatchObject({ code: "network" });
    expect(synced).not.toHaveBeenCalled();
  });
});
