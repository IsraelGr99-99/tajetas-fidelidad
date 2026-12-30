import { describe, expect, test } from "vitest";
import { storedCostById, storedCostsByName } from "./catalog-costs";

const products = [
  { id: "a", name: "Americano · Chico", cost_cents: 1200 },
  { id: "b", name: "Corte clásico", cost_cents: 0 },
  { id: "c", name: "Sin costo", cost_cents: null },
];

describe("costo guardado del catálogo", () => {
  test("al editar se conserva el costo existente, incluido cero", () => {
    expect(storedCostById(products, "a")).toBe(1200);
    expect(storedCostById(products, "b")).toBe(0);
    expect(storedCostById(products, "c")).toBeNull();
    expect(storedCostById(products, null)).toBeNull();
  });

  test("al importar se empata por nombre y variante como lo hace la base", () => {
    const costOf = storedCostsByName(products);
    expect(costOf("  AMERICANO ", "chico")).toBe(1200);
    expect(costOf("corte   clásico", null)).toBe(0);
    expect(costOf("Americano", null)).toBeNull();
    expect(costOf("Producto nuevo", null)).toBeNull();
  });
});
