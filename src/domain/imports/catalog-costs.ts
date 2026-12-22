/**
 * El costo por producto ya no se captura ni se muestra (ADR-035), pero las RPC del
 * catálogo reemplazan `cost_cents` en cada guardado: mandar null borraría el dato que
 * ya existe. Se reenvía el costo vigente para que guardar un producto no lo pierda.
 */
export type StoredCost = { id: string; name: string; cost_cents: number | null };

/** Mismo criterio que `private.catalog_key` en la base: sin distinguir mayúsculas ni espacios repetidos. */
const catalogKey = (value: string) => value.trim().replace(/\s+/g, " ").toLowerCase();

export function storedCostById(products: StoredCost[], id: string | null): number | null {
  return id ? (products.find((p) => p.id === id)?.cost_cents ?? null) : null;
}

/** Busca por nombre completo del catálogo: "Nombre" o "Nombre · Variante". */
export function storedCostsByName(products: StoredCost[]) {
  const costs = new Map(products.map((p) => [catalogKey(p.name), p.cost_cents]));
  return (name: string, variantLabel: string | null): number | null =>
    costs.get(catalogKey(`${name.trim()}${variantLabel?.trim() ? ` · ${variantLabel.trim()}` : ""}`)) ?? null;
}
