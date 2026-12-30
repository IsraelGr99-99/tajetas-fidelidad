import sharp from "sharp";
import { beforeEach, describe, expect, test, vi } from "vitest";

/**
 * H-14 (ADR-037): las acciones verifican con la sesión del usuario y escriben en
 * Storage solo con el cliente de servidor, nunca con la sesión.
 */
const BUSINESS = "00000000-0000-4000-8000-000000000001";
const PRODUCT = "00000000-0000-4000-8000-0000000000d1";
const OLD_LOGO = `${BUSINESS}/11111111-1111-4111-8111-111111111111.jpg`;
const OLD_PHOTO = `${BUSINESS}/${PRODUCT}/11111111-1111-4111-8111-111111111111.jpg`;

const membership = { role: "owner", mfa_pending: false, business_id: BUSINESS, business_slug: "negocio-ejemplo" };
const state = { hasKey: true, productBusiness: BUSINESS, rpcOk: true, uploadError: null as null | { statusCode: string; message: string } };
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
  return state.rpcOk ? { data: { ok: true, previous_logo: OLD_LOGO, previous_path: OLD_PHOTO }, error: null } : { data: null, error: { code: "500" } };
});

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/lib/staff/session", () => ({ getStaffSession: async () => ({ status: "staff", membership }) }));
vi.mock("@/lib/supabase/admin", () => ({ createSupabaseAdminClient: () => (state.hasKey ? { storage: { from: () => ({ upload, remove }) } } : null) }));
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({
    rpc,
    from: (table: string) => ({ select: () => ({ eq: () => ({ single: async () => ({
      data: table === "products" ? { id: PRODUCT, business_id: state.productBusiness, image_path: OLD_PHOTO } : { card_logo_path: OLD_LOGO }, error: null,
    }) }) }) }),
    storage: { from: () => ({ upload: sessionWrite, remove: sessionWrite, getPublicUrl: (path: string) => ({ data: { publicUrl: `https://storage.test/${path}` } }) }) },
  }),
}));

const { saveCardTheme } = await import("./card-theme");
const { updateProductImage } = await import("./product-image");

const jpeg = await sharp({ create: { width: 40, height: 20, channels: 3, background: "#aa3322" } }).jpeg().withExif({ IFD0: { Artist: "MARCA" } }).toBuffer();
const file = (bytes: Uint8Array = jpeg, type = "image/jpeg") => new File([new Uint8Array(bytes)], "foto.jpg", { type });

const cases = {
  logotipo: {
    run: (image: File | null, intent?: string) => {
      const form = new FormData();
      for (const [key, value] of Object.entries({ background: "#172b4d", secondary: "#f6bb54", text: "#ffffff" })) form.set(key, value);
      if (image) form.set("logo", image);
      if (intent) form.set("intent", intent);
      return saveCardTheme({ ok: false, message: "" }, form);
    },
    removeIntent: "remove-logo", old: OLD_LOGO, type: "image/png", format: "png",
    path: new RegExp(`^${BUSINESS}/[0-9a-f-]{36}\\.png$`),
  },
  foto: {
    run: (image: File | null, intent?: string) => {
      const form = new FormData();
      form.set("productId", PRODUCT);
      if (image) form.set("image", image);
      if (intent) form.set("intent", intent);
      return updateProductImage({ ok: false, message: "" }, form);
    },
    removeIntent: "remove", old: OLD_PHOTO, type: "image/webp", format: "webp",
    path: new RegExp(`^${BUSINESS}/${PRODUCT}/[0-9a-f-]{36}\\.webp$`),
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  calls.length = 0;
  Object.assign(state, { hasKey: true, productBusiness: BUSINESS, rpcOk: true, uploadError: null });
  Object.assign(membership, { role: "owner", mfa_pending: false });
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe.each(Object.entries(cases))("subida de %s", (_name, c) => {
  test("sube la imagen rehecha con el cliente de servidor y borra la anterior al final", async () => {
    expect(await c.run(file())).toMatchObject({ ok: true });
    const [path, bytes, options] = upload.mock.calls[0];
    expect(path).toMatch(c.path);
    expect(options.contentType).toBe(c.type);
    expect((await sharp(bytes).metadata()).format).toBe(c.format);
    expect(bytes.includes("MARCA")).toBe(false);
    expect(calls).toEqual([`upload ${path}`, expect.stringMatching(/^rpc /), `remove ${c.old}`]);
    expect(sessionWrite).not.toHaveBeenCalled();
  });

  test("si falla la RPC, borra el objeto nuevo y conserva el anterior", async () => {
    state.rpcOk = false;
    expect(await c.run(file())).toMatchObject({ ok: false });
    expect(remove.mock.calls).toEqual([[[upload.mock.calls[0][0]]]]);
  });

  test("si falla la subida, no cambia la ruta ni borra nada", async () => {
    state.uploadError = { statusCode: "500", message: "fallo" };
    expect(await c.run(file())).toMatchObject({ ok: false });
    expect(rpc).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
  });

  test("sin llave secreta avisa y no usa la sesión del usuario", async () => {
    state.hasKey = false;
    for (const result of [await c.run(file()), await c.run(null, c.removeIntent)]) {
      expect(result).toMatchObject({ ok: false, message: expect.stringContaining("SUPABASE_SECRET_KEY") });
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
    expect(await c.run(file())).toMatchObject({ ok: false });
    expect(await c.run(null, c.removeIntent)).toMatchObject({ ok: false });
    expect(calls).toEqual([]);
  });

  test("rechaza un archivo inválido sin subirlo", async () => {
    expect(await c.run(file(Buffer.from("<svg/>"), "image/png"))).toMatchObject({ ok: false });
    expect(calls).toEqual([]);
  });

  test("quitar la imagen borra el objeto solo después de guardar", async () => {
    expect(await c.run(null, c.removeIntent)).toMatchObject({ ok: true });
    expect(calls).toEqual([expect.stringMatching(/^rpc /), `remove ${c.old}`]);
  });
});

test("no acepta la foto de un producto de otro negocio", async () => {
  state.productBusiness = "00000000-0000-4000-8000-0000000000f2";
  expect(await cases.foto.run(file())).toMatchObject({ ok: false });
  expect(calls).toEqual([]);
});

test("cambiar solo los colores no necesita la llave secreta y conserva el logotipo", async () => {
  state.hasKey = false;
  expect(await cases.logotipo.run(null)).toMatchObject({ ok: true });
  expect(rpc.mock.calls[0][1]).toMatchObject({ p_logo_path: OLD_LOGO });
  expect(remove).not.toHaveBeenCalled();
});
