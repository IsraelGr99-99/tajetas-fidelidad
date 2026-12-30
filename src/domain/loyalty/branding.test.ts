import { describe, expect, test } from "vitest";
import { DEFAULT_CARD_THEME, contrastRatio, isHexColor, readableTextOn } from "./branding";

describe("colores de tarjeta", () => {
  test("valida hexadecimales y contraste de texto", () => {
    expect(isHexColor("#ffffff")).toBe(true);
    expect(isHexColor("red")).toBe(false);
    expect(contrastRatio("#ffffff", "#000000")).toBeCloseTo(21);
    expect(contrastRatio("#ffffff", "#eeeeee")).toBeLessThan(4.5);
  });

  test("el texto sobre cualquier color de acento cumple AA", () => {
    for (let gray = 0; gray <= 255; gray++) {
      const color = `#${gray.toString(16).padStart(2, "0").repeat(3)}`;
      expect(contrastRatio(color, readableTextOn(color)), color).toBeGreaterThanOrEqual(4.5);
    }
    expect(readableTextOn("#172b4d")).toBe("#ffffff");
    expect(readableTextOn("#f6bb54")).toBe("#000000");
  });

  test("el tema neutro cumple los contrastes que exige la base", () => {
    expect(contrastRatio(DEFAULT_CARD_THEME.background, DEFAULT_CARD_THEME.text)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(DEFAULT_CARD_THEME.background, DEFAULT_CARD_THEME.secondary)).toBeGreaterThanOrEqual(3);
  });
});
