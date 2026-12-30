import { NextRequest } from "next/server";
import { beforeEach, expect, test, vi } from "vitest";

vi.mock("server-only", () => ({}));
const rpc = vi.fn();
vi.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient: async () => ({ rpc }) }));
const { POST } = await import("./route");
const { config } = await import("@/proxy");

const cardId = "11111111-1111-4111-8111-111111111111";
const ref = "a".repeat(64);
const call = (body: unknown, cookie = "sb-local-auth-token=x") =>
  POST(new NextRequest("http://localhost/api/tarjeta/estado", { method: "POST", headers: { cookie }, body: JSON.stringify(body) }));

beforeEach(() => rpc.mockReset());

test("una sola RPC, con la sesión del cliente y sin caché", async () => {
  rpc.mockResolvedValue({ error: null, data: {
    ok: true, version: 4, stamps_balance: 2, rewards_balance: 1, stamps_required: 4, token_state: "scanned", next_reward_description: "Un corte",
    last_event: { event_type: "reward_issued" },
    last_change: { kind: "earn", stamps_added: 3, reward_issued: true, reward_description: "Un corte" },
  } });
  const res = await call({ cardId, ref });
  expect(res.status).toBe(200);
  expect(res.headers.get("cache-control")).toContain("no-store");
  expect(await res.json()).toEqual({
    version: 4, stampsBalance: 2, rewardsBalance: 1, stampsRequired: 4, tokenState: "scanned", nextReward: "Un corte",
    lastChange: { kind: "earn", stampsAdded: 3, rewardIssued: true, rewardDescription: "Un corte" },
  });
  expect(rpc.mock.calls).toEqual([["my_card_status", { p_card_id: cardId, p_token_hash: ref }]]);
});

test("tarjeta ajena o inexistente: 404 sin detalles", async () => {
  rpc.mockResolvedValue({ error: null, data: { ok: false, code: "card_not_found" } });
  const res = await call({ cardId, ref: null });
  expect(res.status).toBe(404);
  expect(await res.json()).toEqual({ error: "unavailable" });
});

test("sin sesión o con datos inválidos no llega a la base; si la base falla, 503", async () => {
  expect((await call({ cardId, ref }, "otra=1")).status).toBe(401);
  expect((await call({ cardId: "x", ref })).status).toBe(400);
  expect((await call({ cardId, ref: "token-sin-hash" })).status).toBe(400);
  expect(rpc).not.toHaveBeenCalled();
  rpc.mockResolvedValue({ error: { message: "detalle interno" }, data: null });
  const res = await call({ cardId, ref });
  expect(res.status).toBe(503);
  expect(await res.text()).not.toContain("interno");
});

test("solo esta ruta queda fuera del proxy", () => {
  const matcher = new RegExp(`^${config.matcher[0]}$`);
  expect(matcher.test("/api/tarjeta/estado")).toBe(false);
  for (const path of ["/api/tarjeta/estado/otra", "/api/tarjeta", "/c/uno/tarjeta", "/negocio"]) expect(matcher.test(path)).toBe(true);
});
