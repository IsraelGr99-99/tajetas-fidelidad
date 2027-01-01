import { describe, expect, test } from "vitest";
import { DEFAULT_CARD_THEME, PALETTES, STAMP_ICONS, STAMP_ICON_LABELS, accentStandsOut, contrastRatio, fixContrast, isHexColor, parseStampIcon, readableTextOn, textReads } from "./branding";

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

  test("las paletas listas se leen y no se repiten", () => {
    for (const p of PALETTES) expect({ name: p.name, text: textReads(p), accent: accentStandsOut(p) }).toEqual({ name: p.name, text: true, accent: true });
    expect(new Set(PALETTES.map((p) => p.name)).size).toBe(PALETTES.length);
  });

  test("la corrección siempre alcanza, respeta el fondo y no toca lo que ya se lee", () => {
    const levels = ["00", "33", "77", "99", "cc", "ff"];
    const colors = levels.flatMap((r) => levels.flatMap((g) => levels.map((b) => `#${r}${g}${b}`)));
    for (const background of colors) for (const other of ["#ffffff", "#000000", "#777777", "#ff0000", "#2244cc", background]) {
      const fixed = fixContrast({ background, secondary: other, text: other });
      expect({ background, other, text: textReads(fixed), accent: accentStandsOut(fixed) }).toEqual({ background, other, text: true, accent: true });
      expect(fixed.background).toBe(background);
    }
    expect(fixContrast(PALETTES[3])).toEqual({ background: PALETTES[3].background, secondary: PALETTES[3].secondary, text: PALETTES[3].text });
    // Se queda cerca de lo elegido: un azul que no se lee sigue siendo azul, no blanco puro.
    const { text } = fixContrast({ background: "#172b4d", secondary: "#f6bb54", text: "#3a5fa8" });
    expect(text).not.toBe("#ffffff");
    expect(Number.parseInt(text.slice(5), 16)).toBeGreaterThan(Number.parseInt(text.slice(1, 3), 16));
  });
});

test("cada icono tiene nombre y lo desconocido se dibuja como palomita", () => {
  expect(Object.keys(STAMP_ICON_LABELS)).toEqual([...STAMP_ICONS]);
  for (const value of [undefined, null, "", "tooth", 3]) expect(parseStampIcon(value)).toBe("check");
  expect(parseStampIcon("paw")).toBe("paw");
});
