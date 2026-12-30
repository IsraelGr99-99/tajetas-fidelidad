import { describe, expect, test } from "vitest";
import {
  PRODUCT_TEMPLATE,
  normalizeHeader,
  parseCsv,
  parseMoneyToCents,
  parseProducts,
  parseYesNo,
  toCsv,
} from "./spreadsheet";

describe("valores", () => {
  test.each([
    ["$1,234.50", 123450],
    ["1234,50", 123450],
    ["1.234,50", 123450],
    [" 65 ", 6500],
    [65.5, 6550],
    ["65.555", null],
    ["-5", null],
    ["abc", null],
    ["", null],
  ])("dinero %j → %j", (input, out) => expect(parseMoneyToCents(input)).toBe(out));

  test("sí/no y encabezados", () => {
    expect(parseYesNo("Sí", false)).toBe(true);
    expect(parseYesNo("no", true)).toBe(false);
    expect(parseYesNo("", true)).toBe(true);
    expect(parseYesNo("tal vez", true)).toBeNull();
    expect(normalizeHeader(" Categoría ")).toBe("categoria");
  });
});

describe("catálogo", () => {
  test("la plantilla se interpreta sin errores", () => {
    const r = parseProducts(PRODUCT_TEMPLATE);
    expect(r.errors).toEqual([]);
    expect(r.rows).toHaveLength(4);
    expect(r.rows[0]).toMatchObject({ name: "Servicio básico", priceCents: 15000, eligible: true, active: true });
    expect(r.rows[3]).toMatchObject({ name: "Servicio especial", eligible: false });
  });

  test("encabezados alternativos y errores por renglón", () => {
    const r = parseProducts([
      ["Producto", "Precio de venta", "Elegible"],
      ["Latte", "$70", "si"],
      ["", "10", "no"],
      ["Latte", "70", "si"],
      ["Mocha", "gratis", "si"],
    ]);
    expect(r.rows.map((x) => x.name)).toEqual(["Latte"]);
    expect(r.rows[0].category).toBe("General");
    expect(r.errors.map((e) => e.row)).toEqual([3, 4, 5]);
    expect(r.errors[1].message).toContain("repetido");
  });

  test("un archivo anterior con columna Costo se acepta y esa columna se ignora", () => {
    const r = parseProducts([
      ["Nombre", "Precio", "Costo"],
      ["Latte", "70", "no es un monto"],
    ]);
    expect(r.errors).toEqual([]);
    expect(r.rows).toEqual([{ row: 2, name: "Latte", variantLabel: null, category: "General", priceCents: 7000, eligible: false, active: true }]);
  });

  test("faltan columnas obligatorias", () => {
    expect(parseProducts([["Categoría"], ["Bebidas"]]).missingColumns).toEqual(["Nombre", "Precio"]);
  });

  test("variantes distintas son válidas; repetición con mayúsculas no", () => {
    const result = parseProducts([
      ["Nombre", "Tamaño", "Categoría", "Precio"],
      ["Americano", "Chico", "Bebidas", 45],
      ["americano", "Grande", "bebidas", 59],
      ["AMERICANO", "chico", "BEBIDAS", 45],
    ]);
    expect(result.rows).toHaveLength(2);
    expect(result.rows[0].variantLabel).toBe("Chico");
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].message).toContain("repetido");
  });
});

describe("CSV", () => {
  test("detecta punto y coma, respeta comillas y BOM", () => {
    expect(parseCsv('﻿Nombre;Precio\r\n"Café; especial";"1.234,50"\n')).toEqual([
      ["Nombre", "Precio"],
      ["Café; especial", "1.234,50"],
    ]);
  });
  test("ida y vuelta de la plantilla", () => {
    expect(parseCsv(toCsv(PRODUCT_TEMPLATE))).toEqual(PRODUCT_TEMPLATE);
  });
});
