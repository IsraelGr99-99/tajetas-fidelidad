import { afterEach, expect, test, vi } from "vitest";

/** ADR-053: la descarga sale de la sesión, nunca de la dirección, y todo fallo regresa a la tarjeta con su motivo. */
vi.mock("server-only", () => ({}));
let card: { ok: boolean; card?: { id: string } } = { ok: true, card: { id: "mia" } };
let only: ReadonlySet<string> | null = null;
let configured = true;
const issue = vi.fn(async () => ({ ok: true, response: new Response("pase") }) as { ok: true; response: Response } | { ok: false; code: string });
vi.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient: async () => ({ rpc: async () => ({ data: card }) }) }));
vi.mock("@/lib/wallet/apple", () => ({ appleWalletConfig: () => (configured ? { onlyBusinesses: only } : null), issueApplePass: issue }));
const { GET } = await import("@/app/c/[slug]/tarjeta/pase-apple/route");
const get = (slug = "cafe") => GET(new Request(`http://app/c/${slug}/tarjeta/pase-apple?card=otra`), { params: Promise.resolve({ slug }) });
const to = async (slug?: string) => (await get(slug)).headers.get("location");

afterEach(() => { card = { ok: true, card: { id: "mia" } }; only = null; configured = true; issue.mockClear(); });

test("entrega solo la tarjeta de la sesión", async () => {
  expect(await (await get()).text()).toBe("pase");
  expect(issue).toHaveBeenCalledWith("mia");
});

test("sin sesión, apagado, fuera de la lista, en pausa o con falla: regresa a la tarjeta", async () => {
  card = { ok: false };
  expect(await to()).toBe("/c/cafe/tarjeta");
  card = { ok: true, card: { id: "otra" } };
  configured = false;
  expect(await to()).toBe("/c/cafe/tarjeta?wallet=error#wallet-titulo");
  configured = true;
  only = new Set(["prueba"]);
  expect(await to()).toContain("wallet=error");
  only = null;
  expect(issue).not.toHaveBeenCalled();
  issue.mockResolvedValueOnce({ ok: false, code: "program_closed" });
  expect(await to()).toContain("wallet=programa");
  issue.mockRejectedValueOnce(new Error("db_unavailable"));
  expect(await to()).toContain("wallet=error");
  expect((await get("../x")).status).toBe(404);
});

test("freno por tarjeta", async () => {
  card = { ok: true, card: { id: "insistente" } };
  for (let i = 0; i < 10; i++) expect((await get()).status).toBe(200);
  expect(await to()).toContain("wallet=espera");
});
