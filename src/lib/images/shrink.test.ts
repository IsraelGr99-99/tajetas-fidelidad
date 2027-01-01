import { describe, expect, test } from "vitest";
import { coverCrop, prepareCover, prepareWideLogo, visibleBox, wideLogoAdvice, wideLogoFacts } from "./shrink";
import { COVER, WIDE_LOGO } from "./sizes";

/** Lienzo RGBA transparente con un rectángulo pintado. */
function canvas(width: number, height: number, box: { x: number; y: number; width: number; height: number }, rgb = [255, 255, 255]) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = box.y; y < box.y + box.height; y++) for (let x = box.x; x < box.x + box.width; x++) data.set([...rgb, 255], (y * width + x) * 4);
  return data;
}

test("las medidas son las que recomienda Google Wallet", () => {
  expect(WIDE_LOGO.width / WIDE_LOGO.height).toBe(16 / 5);
  expect(COVER).toEqual({ width: 1032, height: 812 });
});

describe("recorte de la portada", () => {
  test("conserva la proporción, usa todo lo que cabe y se mueve por el lado que sobra", () => {
    for (const [w, h, axis] of [[4000, 1000, "x"], [1000, 4000, "y"], [1032, 812, null]] as const) for (const position of [0, 0.5, 1]) {
      const c = coverCrop(w, h, position);
      expect(c.axis).toBe(axis);
      expect(c.width / c.height).toBeCloseTo(COVER.width / COVER.height, 6);
      expect(c.x).toBeGreaterThanOrEqual(0);
      expect(c.y).toBeGreaterThanOrEqual(0);
      expect(c.x + c.width).toBeLessThanOrEqual(w + 1e-6);
      expect(c.y + c.height).toBeLessThanOrEqual(h + 1e-6);
    }
    expect(coverCrop(1000, 4000, 0).y).toBe(0);
    expect(coverCrop(1000, 4000, 1).y).toBeGreaterThan(3000);
  });
});

describe("avisos del logotipo ancho", () => {
  test("encuentra el dibujo entre bordes transparentes", () => {
    expect(visibleBox(canvas(20, 10, { x: 3, y: 2, width: 12, height: 5 }), 20, 10)).toEqual({ x: 3, y: 2, width: 12, height: 5 });
    expect(visibleBox(new Uint8ClampedArray(400), 10, 10)).toBeNull();
  });
  test("avisa si es casi cuadrado, trae fondo o se pierde sobre la tarjeta; si no, calla", () => {
    const square = { x: 0, y: 0, width: 10, height: 10 };
    const boxed = wideLogoFacts(canvas(10, 10, square), 10, square);
    expect(boxed).toEqual({ boxed: true, narrow: true, ink: "#ffffff" });
    expect(wideLogoAdvice(boxed, "#ffffff")).toHaveLength(2);
    const free = { boxed: false, narrow: false, ink: "#1a2b4c" };
    expect(wideLogoAdvice(free, "#172b4d")).toEqual([expect.stringContaining("Casi no se distingue")]);
    expect(wideLogoAdvice(free, "#ffffff")).toEqual([]);
  });
});

test("un archivo que no es imagen se rechaza con su motivo", async () => {
  const pdf = new File(["x"], "a.pdf", { type: "application/pdf" });
  for (const prepare of [prepareCover, prepareWideLogo]) expect(await prepare(pdf)).toMatchObject({ ok: false, message: expect.stringContaining("JPG, PNG o WebP") });
});
