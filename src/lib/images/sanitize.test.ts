import sharp, { type Color } from "sharp";
import { describe, expect, test, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { LOGO_SIZE, MAX_IMAGE_BYTES, sanitizeImage } = await import("./sanitize");

/** Todas las imágenes se generan aquí; no hay fotos reales en el repositorio. */
const RED = { r: 200, g: 30, b: 30 };
const solid = (width: number, height: number, background: Color = RED, channels: 3 | 4 = 3) =>
  sharp({ create: { width, height, channels, background } });

async function accepted(bytes: Uint8Array, type: string) {
  const result = await sanitizeImage(bytes, type);
  if (!result.ok) throw new Error(`rechazada: ${result.reason}`);
  return { ...result.image, metadata: await sharp(result.image.bytes).metadata() };
}

function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  return Buffer.concat([length, Buffer.from(type, "latin1"), data, Buffer.alloc(4)]);
}

describe("sanitizeImage: resultado", () => {
  test("un JPEG con EXIF, GPS y XMP sale como PNG sin metadatos", async () => {
    const input = await solid(300, 200).jpeg()
      .withExif({ IFD0: { Artist: "MARCA-AUTOR" }, IFD3: { GPSLatitudeRef: "N", GPSLatitude: "19/1 2/1 3/1" } })
      .withXmp('<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"/>MARCA-XMP</x:xmpmeta>')
      .toBuffer();
    const before = await sharp(input).metadata();
    expect(before.exif).toBeDefined();
    expect(before.xmp).toBeDefined();
    expect(input.includes("MARCA-AUTOR")).toBe(true);

    const out = await accepted(input, "image/jpeg");
    expect(out.metadata.format).toBe("png");
    for (const key of ["exif", "xmp", "iptc", "icc", "orientation"] as const) expect(out.metadata[key]).toBeUndefined();
    for (const mark of ["MARCA-AUTOR", "MARCA-XMP", "Exif"]) expect(out.bytes.includes(mark)).toBe(false);
  });

  test("aplica la orientación EXIF antes de quitarla", async () => {
    // 80×40 con la mitad izquierda azul y orientación 6 (girar 90° a la derecha): arriba queda azul.
    const input = await solid(80, 40).composite([{ input: await solid(40, 40, { r: 0, g: 0, b: 255 }).png().toBuffer(), left: 0, top: 0 }])
      .jpeg({ quality: 100 }).withMetadata({ orientation: 6 }).toBuffer();
    const out = await accepted(input, "image/jpeg");
    const { data, info } = await sharp(out.bytes).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const pixel = (x: number, y: number) => [...data.subarray((y * info.width + x) * info.channels, (y * info.width + x) * info.channels + 3)];
    expect(pixel(330, 82)[2]).toBeGreaterThan(200);
    expect(pixel(330, 577)[0]).toBeGreaterThan(150);
  });

  test.each(["jpeg", "png", "webp"] as const)("un políglota %s pierde la carga añadida", async (format) => {
    const payload = Buffer.from("<script>alert('CARGA')</script>PK\u0003\u0004CARGA");
    const input = Buffer.concat([await solid(50, 50).toFormat(format).toBuffer(), payload]);
    expect(input.includes("CARGA")).toBe(true);
    const out = await accepted(input, `image/${format}`);
    expect(out.bytes.includes("CARGA")).toBe(false);
    expect(out.bytes.includes("<script")).toBe(false);
  });

  test("el logotipo sale PNG de 660×660, sin deformar y con transparencia", async () => {
    const wide = await accepted(await solid(400, 100).png().toBuffer(), "image/png");
    expect(wide.contentType).toBe("image/png");
    expect(wide.metadata).toMatchObject({ format: "png", width: LOGO_SIZE, height: LOGO_SIZE, hasAlpha: true });
    const { data } = await sharp(wide.bytes).raw().toBuffer({ resolveWithObject: true });
    const alpha = (x: number, y: number) => data[(y * LOGO_SIZE + x) * 4 + 3];
    expect(alpha(330, 5)).toBe(0);
    expect(alpha(330, 330)).toBe(255);

    const translucent = await accepted(await solid(100, 100, { ...RED, alpha: 0.5 }, 4).png().toBuffer(), "image/png");
    const center = await sharp(translucent.bytes).extract({ left: 330, top: 330, width: 1, height: 1 }).raw().toBuffer();
    expect(center[3]).toBeGreaterThan(120);
    expect(center[3]).toBeLessThan(135);
  });

  test("el peor caso de logotipo cabe en el límite de 2 MB del bucket", async () => {
    const noise = Buffer.from(Array.from({ length: LOGO_SIZE * LOGO_SIZE * 3 }, (_, i) => (Math.imul(i ^ (i >>> 15), 2654435761) >>> 13) & 255));
    const input = await sharp(noise, { raw: { width: LOGO_SIZE, height: LOGO_SIZE, channels: 3 } }).jpeg({ quality: 100 }).toBuffer();
    const out = await accepted(input, "image/jpeg");
    expect(out.bytes.length).toBeLessThan(MAX_IMAGE_BYTES);
  });
});

describe("sanitizeImage: logotipo ancho y portada (ADR-046)", () => {
  const as = async (bytes: Uint8Array, kind: "wide_logo" | "cover") => {
    const result = await sanitizeImage(bytes, "image/png", kind);
    if (!result.ok) throw new Error(result.reason);
    return { bytes: result.image.bytes, metadata: await sharp(result.image.bytes).metadata() };
  };
  const noise = (width: number, height: number, channels: 3 | 4) =>
    sharp(Buffer.from(Array.from({ length: width * height * channels }, (_, i) => (Math.imul(i ^ (i >>> 15), 2654435761) >>> 13) & 255)), { raw: { width, height, channels } });

  test("el ancho sale PNG 1280×400 (16:5), completo y con transparencia", async () => {
    const out = await as(await solid(400, 400).png().toBuffer(), "wide_logo");
    expect(out.metadata).toMatchObject({ format: "png", width: 1280, height: 400, hasAlpha: true });
    const { data } = await sharp(out.bytes).raw().toBuffer({ resolveWithObject: true });
    const alpha = (x: number, y: number) => data[(y * 1280 + x) * 4 + 3];
    expect([alpha(5, 200), alpha(640, 5), alpha(640, 395)]).toEqual([0, 255, 255]);
  });

  test("la portada sale PNG 1032×812 recortada al centro, sin franjas ni deformar", async () => {
    // Un círculo en un lienzo muy ancho debe seguir siendo un círculo.
    const circle = Buffer.from('<svg width="3000" height="812"><rect width="3000" height="812" fill="#fff"/><circle cx="1500" cy="406" r="200" fill="#c81e1e"/></svg>');
    const out = await as(await sharp(circle).png().toBuffer(), "cover");
    expect(out.metadata).toMatchObject({ format: "png", width: 1032, height: 812 });
    const { data, info } = await sharp(out.bytes).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const red = (x: number, y: number) => data[(y * info.width + x) * info.channels + 1] < 120;
    expect([red(516 - 190, 406), red(516 + 190, 406), red(516, 406 - 190), red(516, 406 + 190)]).toEqual([true, true, true, true]);
    expect([red(516 - 210, 406), red(516 + 210, 406), red(516, 406 - 210), red(516, 406 + 210)]).toEqual([false, false, false, false]);
  });

  test("el peor caso de las dos cabe en el límite del bucket", async () => {
    const wide = await as(await noise(640, 200, 4).resize(1280, 400, { kernel: "nearest" }).png().toBuffer(), "wide_logo");
    const cover = await as(await noise(516, 406, 3).resize(1032, 812, { kernel: "nearest" }).png().toBuffer(), "cover");
    expect(wide.bytes.length).toBeLessThanOrEqual(MAX_IMAGE_BYTES);
    expect(cover.bytes.length).toBeLessThan(1_000_000);
  });
});

describe("sanitizeImage: rechazos", () => {
  const reason = async (bytes: Uint8Array, type: string) => {
    const result = await sanitizeImage(bytes, type);
    return result.ok ? "aceptada" : result.reason;
  };

  test("dimensiones excesivas en un archivo pequeño (bomba de descompresión)", async () => {
    const bomb = await solid(6000, 6000).png({ compressionLevel: 9 }).toBuffer();
    expect(bomb.length).toBeLessThan(MAX_IMAGE_BYTES);
    expect(await reason(bomb, "image/png")).toBe("too_many_pixels");
  });

  test("WebP animado y PNG animado", async () => {
    const frames = Buffer.concat([Buffer.alloc(20 * 20 * 3, 10), Buffer.alloc(20 * 20 * 3, 240)]);
    const webp = await sharp(frames, { raw: { width: 20, height: 40, channels: 3, pageHeight: 20 } }).webp({ loop: 0, delay: [100, 100] }).toBuffer();
    expect((await sharp(webp).metadata()).pages).toBe(2);
    expect(await reason(webp, "image/webp")).toBe("animated");

    const png = await solid(20, 20).png().toBuffer();
    const afterHeader = 8 + 12 + 13;
    const apng = Buffer.concat([png.subarray(0, afterHeader), pngChunk("acTL", Buffer.from([0, 0, 0, 2, 0, 0, 0, 0])), png.subarray(afterHeader)]);
    expect(await reason(apng, "image/png")).toBe("animated");
  });

  test("SVG y otros formatos, aunque se declaren como PNG", async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>1</script></svg>');
    expect(await reason(svg, "image/svg+xml")).toBe("unsupported");
    expect(await reason(svg, "image/png")).toBe("unsupported");
    expect(await reason(await solid(10, 10).gif().toBuffer(), "image/png")).toBe("unsupported");
    expect(await reason(await solid(10, 10).tiff().toBuffer(), "image/png")).toBe("unsupported");
    expect(await reason(new Uint8Array(), "image/png")).toBe("unsupported");
  });

  test("tipo declarado falso", async () => {
    expect(await reason(await solid(10, 10).png().toBuffer(), "image/jpeg")).toBe("type_mismatch");
    expect(await reason(await solid(10, 10).jpeg().toBuffer(), "")).toBe("type_mismatch");
  });

  test.each(["jpeg", "png", "webp"] as const)("%s truncado o con solo la firma", async (format) => {
    const noise = Buffer.from(Array.from({ length: 200 * 200 * 3 }, (_, i) => (i * 7919) % 251));
    const whole = await sharp(noise, { raw: { width: 200, height: 200, channels: 3 } }).toFormat(format).toBuffer();
    expect(await reason(whole, `image/${format}`)).toBe("aceptada");
    expect(await reason(whole.subarray(0, Math.floor(whole.length / 2)), `image/${format}`)).toBe("corrupt");
    expect(await reason(whole.subarray(0, 12), `image/${format}`)).toBe("corrupt");
  });

  test("más de 2 MB", async () => {
    const png = await solid(10, 10).png().toBuffer();
    expect(await reason(Buffer.concat([png, Buffer.alloc(MAX_IMAGE_BYTES)]), "image/png")).toBe("too_large");
  });
});
