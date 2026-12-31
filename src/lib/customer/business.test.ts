import { beforeEach, describe, expect, test, vi } from "vitest";

/** ADR-039: la página pública pide un negocio por enlace exacto; la tabla ya no es pública. */
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("404"); } }));
const createClient = vi.fn();
vi.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient: () => createClient() }));

const { getCustomerBusiness, readBusinessProfile } = await import("./business");

const row = {
  name: "Estudio Uno", customer_enrollment_open: true, card_background_color: "#111111", card_secondary_color: "#eeeeee", card_text_color: "#ffffff",
  card_logo_path: "n/logo.png", brand_headline: "Vuelve", brand_description: null, brand_cta: null, brand_terms: null,
  privacy_responsible: null, privacy_address: null, privacy_email: null,
};
const rpc = vi.fn();
const maybeSingle = vi.fn();
const eq = vi.fn<(column: string, value: string) => { maybeSingle: typeof maybeSingle }>(() => ({ maybeSingle }));
const from = vi.fn(() => ({ select: () => ({ eq }) }));
const client = { rpc, from, storage: { from: () => ({ getPublicUrl: (path: string) => ({ data: { publicUrl: `https://img.test/${path}` } }) }) } };

beforeEach(() => {
  vi.clearAllMocks();
  createClient.mockResolvedValue(client);
});

describe("getCustomerBusiness", () => {
  test("lee por la función pública y nunca toca la tabla", async () => {
    rpc.mockResolvedValue({ data: { ok: true, business: row }, error: null });
    expect(await getCustomerBusiness("estudio-uno")).toMatchObject({
      theme: { businessName: "Estudio Uno", logoUrl: "https://img.test/n/logo.png" }, brand: { headline: "Vuelve" }, enrollmentOpen: true, configured: true,
    });
    expect(rpc).toHaveBeenCalledWith("get_public_business", { p_slug: "estudio-uno" });
    expect(from).not.toHaveBeenCalled();
  });

  test("trae logotipo ancho, portada y sello; sin la migración 20270107100000 usa los de siempre", async () => {
    rpc.mockResolvedValue({ data: { ok: true, business: { ...row, card_wide_logo_path: "n/ancho.png", card_cover_path: "n/portada.png", card_stamp_icon: "paw" } }, error: null });
    expect((await getCustomerBusiness("con-diseno")).theme).toMatchObject({ wideLogoUrl: "https://img.test/n/ancho.png", coverUrl: "https://img.test/n/portada.png", stampIcon: "paw" });
    rpc.mockResolvedValue({ data: { ok: true, business: row }, error: null });
    expect((await getCustomerBusiness("sin-diseno")).theme).toMatchObject({ wideLogoUrl: null, coverUrl: null, stampIcon: "check" });
  });

  test("respeta el registro cerrado", async () => {
    rpc.mockResolvedValue({ data: { ok: true, business: { ...row, customer_enrollment_open: false } }, error: null });
    expect(await getCustomerBusiness("cerrado")).toMatchObject({ enrollmentOpen: false });
  });

  test("un enlace inexistente o inválido es 404", async () => {
    rpc.mockResolvedValue({ data: { ok: false, code: "not_found" }, error: null });
    await expect(getCustomerBusiness("no-existe")).rejects.toThrow("404");
    rpc.mockClear();
    await expect(getCustomerBusiness("No Válido")).rejects.toThrow("404");
    expect(rpc).not.toHaveBeenCalled();
  });

  test("una falla de la base no es un 404 ni recurre a la tabla", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "57014" } });
    await expect(getCustomerBusiness("falla")).rejects.toThrow("No se pudo leer el negocio (57014)");
    rpc.mockResolvedValue({ data: null, error: null });
    await expect(getCustomerBusiness("respuesta-rara")).rejects.toThrow("No se pudo leer el negocio");
    expect(from).not.toHaveBeenCalled();
  });

  test("si la migración aún no se aplica, lee la tabla como antes", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "PGRST202" } });
    maybeSingle.mockResolvedValue({ data: row, error: null });
    expect(await getCustomerBusiness("transicion")).toMatchObject({ theme: { businessName: "Estudio Uno" } });
    expect(eq).toHaveBeenCalledWith("slug", "transicion");
    maybeSingle.mockResolvedValue({ data: null, error: null });
    await expect(getCustomerBusiness("transicion-404")).rejects.toThrow("404");
  });
});

test("la consola lee su propio negocio por id, con los permisos de la sesión", async () => {
  maybeSingle.mockResolvedValue({ data: row, error: null });
  type Client = Parameters<typeof readBusinessProfile>[0];
  expect(await readBusinessProfile(client as unknown as Client, "id-1")).toMatchObject({ theme: { businessName: "Estudio Uno" } });
  expect(eq).toHaveBeenCalledWith("id", "id-1");
  expect(rpc).not.toHaveBeenCalled();
});
