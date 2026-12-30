"use client";

import { importProductsAction } from "@/actions/catalog-import";
import { PRODUCT_TEMPLATE, parseProducts } from "@/domain/imports/spreadsheet";
import { formatMxn } from "@/lib/format";
import { ImportWizard } from "./ImportWizard";

export function ProductImport({ existingNames }: { existingNames: string[] }) {
  const existing = new Set(existingNames.map((n) => n.toLocaleLowerCase("es-MX")));
  return (
    <ImportWizard
      title="Importar productos y servicios"
      description={
        <>
          Sube tu lista en Excel o CSV. Cada combinación de nombre y tamaño/medida es una variante con su propio precio. Si ya existe se actualiza. Columnas: Nombre, Tamaño o medida (opcional), Categoría,
          Precio, Suma sello (Sí/No), Activo (Sí/No).
        </>
      }
      templateName="plantilla-catalogo.csv"
      template={PRODUCT_TEMPLATE}
      parse={parseProducts}
      columns={[
        { label: "Producto", render: (r) => `${r.name}${r.variantLabel ? ` · ${r.variantLabel}` : ""}` },
        { label: "Categoría", render: (r) => r.category },
        { label: "Precio", render: (r) => formatMxn(r.priceCents), align: "right" },
        { label: "Sello", render: (r) => (r.eligible ? "Sí" : "No") },
        { label: "Acción", render: (r) => (existing.has(`${r.name}${r.variantLabel ? ` · ${r.variantLabel}` : ""}`.toLocaleLowerCase("es-MX")) ? "Actualizar" : "Nuevo") },
      ]}
      confirmLabel={(n) => `Importar ${n} producto${n === 1 ? "" : "s"}`}
      onImport={(rows) =>
        importProductsAction(
          rows.map((r) => ({ name: r.name, variantLabel: r.variantLabel, category: r.category, priceCents: r.priceCents, eligible: r.eligible, active: r.active })),
        )
      }
    />
  );
}
