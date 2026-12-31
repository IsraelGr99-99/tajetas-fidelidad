import sharp from "sharp";
import { beforeEach, describe, expect, test, vi } from "vitest";

/**
 * H-14 (ADR-037): las acciones verifican con la sesión del usuario y escriben en
 * Storage solo con el cliente de servidor, nunca con la sesión.
 */
const BUSINESS = "00000000-0000-4000-8000-000000000001";
const OLD_LOGO = `${BUSINESS}/11111111-1111-4111-8111-111111111111.jpg`;

const membership = { role: "owner", mfa_pending: false, business_id: BUSINESS, business_slug: "negocio-ejemplo" };
const state = { hasKey: true, rpcOk: true, rpcCode: "500", replaced: [] as string[], uploadError: null as null | { statusCode: string; message: string } };
const calls: string[] = [];
const upload = vi.fn(async (path: string, bytes: Buffer, options: { contentType: string }) => {
  void bytes; void options;
  calls.push(`upload ${path}`);
  return { error: state.uploadError };
});
const remove = vi.fn(async (paths: string[]) => { calls.push(`remove ${paths.join()}`); return { error: null }; });
const sessionWrite = vi.fn(async () => ({ error: null }));
const rpc = vi.fn(async (name: string, args: Record<string, unknown>) => {
  void args;
  calls.push(`rpc ${name}`);
  return state.rpcOk ? { data: { ok: true, replaced: state.replaced }, error: null } : { data: null, error: { code: state.rpcCode } };
});

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/lib/staff/session", () => ({ getStaffSession: async () => ({ status: "staff", membership }) }));
vi.mock("@/lib/supabase/admin", () => ({ createSupabaseAdminClient: () => (state.hasKey ? { storage: { from: () => ({ upload, remove }) } } : null) }));
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({
    rpc,
    storage: { from: () => ({ upload: sessionWrite, remove: sessionWrite, getPublicUrl: (path: string) => ({ data: { publicUrl: `https://storage.test/${path}` } }) }) },
  }),
}));

const refreshWallet = vi.fn((businessId: string) => { calls.push(`wallet ${businessId}`); });
vi.mock("@/lib/wallet/sync", () => ({ refreshWalletDesignAfterResponse: (id: string) => refreshWallet(id) }));

const { saveCardTheme } = await import("./card-theme");

const jpeg = await sharp({ create: { width: 40, height: 20, channels: 3, background: "#aa3322" } }).jpeg().withExif({ IFD0: { Artist: "MARCA" } }).toBuffer();
const file = (bytes: Uint8Array = jpeg, type = "image/jpeg") => new File([new Uint8Array(bytes)], "foto.jpg", { type });

const run = (image: File | Record<string, File> | null, remove: string[] = [], fields: Record<string, string> = {}) => {
  const form = new FormData();
  for (const [key, value] of Object.entries({ background: "#172b4d", secondary: "#f6bb54", text: "#ffffff", stampIcon: "star", ...fields })) form.set(key, value);
  for (const [kind, value] of Object.entries(image instanceof File ? { logo: image } : image ?? {})) form.set(kind, value);
  for (const kind of remove) form.append("remove", kind);
  return saveCardTheme({ ok: false, message: "" }, form);
};

beforeEach(() => {
  vi.clearAllMocks();
  calls.length = 0;
  Object.assign(state, { hasKey: true, rpcOk: true, rpcCode: "500", replaced: [], uploadError: null });
  Object.assign(membership, { role: "owner", mfa_pending: false });
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("subida del logotipo", () => {
  test("sube la imagen rehecha con el cliente de servidor y borra la anterior al final", async () => {
    state.replaced = [OLD_LOGO];
    expect(await run(file())).toMatchObject({ ok: true });
    const [path, bytes, options] = upload.mock.calls[0];
    expect(path).toMatch(new RegExp(`^${BUSINESS}/[0-9a-f-]{36}\\.png$`));
    expect(options.contentType).toBe("image/png");
    expect((await sharp(bytes).metadata()).format).toBe("png");
    expect(bytes.includes("MARCA")).toBe(false);
    expect(calls).toEqual([`upload ${path}`, expect.stringMatching(/^rpc /), `remove ${OLD_LOGO}`, `wallet ${BUSINESS}`]);
    expect(sessionWrite).not.toHaveBeenCalled();
  });

  test("si falla la RPC, borra el objeto nuevo y conserva el anterior", async () => {
    state.rpcOk = false;
    expect(await run(file())).toMatchObject({ ok: false });
    expect(refreshWallet).not.toHaveBeenCalled();
    expect(remove.mock.calls).toEqual([[[upload.mock.calls[0][0]]]]);
  });

  test("si no hubo respuesta, quizá sí se guardó: no borra nada", async () => {
    Object.assign(state, { rpcOk: false, rpcCode: "" });
    expect(await run(file())).toMatchObject({ ok: false });
    expect(remove).not.toHaveBeenCalled();
  });

  test("si falla la subida, no cambia la ruta ni borra nada", async () => {
    state.uploadError = { statusCode: "500", message: "fallo" };
    expect(await run(file())).toMatchObject({ ok: false });
    expect(rpc).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
  });

  test("sin llave secreta avisa y no usa la sesión del usuario", async () => {
    state.hasKey = false;
    for (const result of [await run(file()), await run(null, ["logo"])]) {
      expect(result).toMatchObject({ ok: false, message: expect.stringContaining("no podemos guardar ni quitar imágenes") });
    }
    expect(calls).toEqual([]);
    expect(sessionWrite).not.toHaveBeenCalled();
  });

  test.each([
    ["segundo paso pendiente", { mfa_pending: true }],
    ["rol manager", { role: "manager" }],
    ["rol barista", { role: "barista" }],
  ])("rechaza con %s sin tocar Storage", async (_case, change) => {
    Object.assign(membership, change);
    expect(await run(file())).toMatchObject({ ok: false });
    expect(await run(null, ["logo", "cover"])).toMatchObject({ ok: false });
    expect(calls).toEqual([]);
  });

  test("rechaza un archivo inválido sin subirlo", async () => {
    expect(await run(file(Buffer.from("<svg/>"), "image/png"))).toMatchObject({ ok: false });
    expect(calls).toEqual([]);
  });

  test("quitar la imagen borra el objeto solo después de guardar", async () => {
    state.replaced = [OLD_LOGO];
    expect(await run(null, ["logo"])).toMatchObject({ ok: true });
    expect(rpc.mock.calls[0][1]).toMatchObject({ p_images: { logo: null } });
    expect(calls).toEqual([expect.stringMatching(/^rpc /), `remove ${OLD_LOGO}`, `wallet ${BUSINESS}`]);
  });
});

test("cambiar solo los colores no necesita la llave secreta y no nombra ninguna imagen", async () => {
  state.hasKey = false;
  expect(await run(null)).toMatchObject({ ok: true });
  expect(rpc.mock.calls[0][1]).toMatchObject({ p_images: {}, p_stamp_icon: "star" });
  expect(remove).not.toHaveBeenCalled();
});

describe("logotipo ancho y portada (ADR-046)", () => {
  test("las tres imágenes salen en su medida y cada ruta va a su lugar", async () => {
    expect(await run({ logo: file(), wide_logo: file(), cover: file() })).toMatchObject({ ok: true });
    const sizes = await Promise.all(upload.mock.calls.map(async ([, bytes]) => { const m = await sharp(bytes).metadata(); return [m.width, m.height]; }));
    expect(sizes).toEqual([[660, 660], [1280, 400], [1032, 812]]);
    const [logo, wide_logo, cover] = upload.mock.calls.map(([path]) => path);
    expect(rpc.mock.calls[0]).toEqual(["set_business_card_design", expect.objectContaining({ p_business_id: BUSINESS, p_images: { logo, wide_logo, cover } })]);
  });

  test("una imagen mala no deja otra a medias y dice cuál es", async () => {
    expect(await run({ logo: file(), cover: file(Buffer.from("<svg/>"), "image/png") })).toEqual({ ok: false, message: expect.stringContaining("Foto de portada: ") });
    expect(calls).toEqual([]);
  });

  test("si la segunda subida falla, borra la primera y no guarda", async () => {
    upload.mockImplementationOnce(async (path) => { calls.push(`upload ${path}`); return { error: null }; });
    state.uploadError = { statusCode: "500", message: "fallo" };
    expect(await run({ logo: file(), cover: file() })).toMatchObject({ ok: false });
    expect(rpc).not.toHaveBeenCalled();
    expect(remove.mock.calls).toEqual([[[upload.mock.calls[0][0]]]]);
  });

  test("elegir una imagen nueva gana a quitarla; un nombre desconocido se ignora", async () => {
    await run({ cover: file() }, ["cover", "wide_logo", "otra"]);
    expect(rpc.mock.calls[0][1]).toMatchObject({ p_images: { cover: upload.mock.calls[0][0], wide_logo: null } });
    expect(Object.keys(rpc.mock.calls[0][1].p_images as object).sort()).toEqual(["cover", "wide_logo"]);
  });
});

test.each([
  ["texto ilegible", { text: "#23395d" }, "texto"],
  ["sellos que no se distinguen", { secondary: "#23395d" }, "sellos"],
  ["color inválido", { background: "red" }, "colores válidos"],
  ["dibujo fuera de la lista", { stampIcon: "tooth" }, "dibujo"],
])("%s: se rechaza antes de tocar nada", async (_case, fields, text) => {
  expect(await run(file(), [], fields)).toEqual({ ok: false, message: expect.stringContaining(text) });
  expect(calls).toEqual([]);
});
