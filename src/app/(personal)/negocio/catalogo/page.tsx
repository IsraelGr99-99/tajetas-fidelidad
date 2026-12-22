import type { Metadata } from "next";
import { ProductImport } from "@/components/imports/ProductImport";
import { Notice } from "@/components/staff/OperationParts";
import { SectionNav } from "@/components/staff/SectionNav";
import { requireCapability } from "@/lib/staff/session";
import { demoProductImage } from "@/lib/demo-product-images";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { CatalogList, type CatalogRow } from "./CatalogList";
import { CategoryManager } from "./CategoryManager";
import { ProductForm } from "./ProductForm";

export const metadata: Metadata = { title: "Catálogo" };

export default async function CatalogPage() {
  const { membership } = await requireCapability("manage_campaigns");
  const supabase = await createSupabaseServerClient();
  const [catalogResult, categoryResult] = await Promise.all([
    supabase?.rpc("admin_catalog", { p_business_id: membership.business_id }),
    supabase?.from("product_categories").select("name").eq("business_id", membership.business_id).order("name"),
  ]);
  const { data, error } = catalogResult ?? { data: null, error: true };
  const rows = (data?.ok ? data.products : []) as (Omit<CatalogRow, "image_url"> & { image_path?: string | null })[];
  // Solo viajan al navegador los campos que usa el catálogo (`admin_catalog` también devuelve el costo interno).
  const products = rows.map((p): CatalogRow => ({
    id: p.id, name: p.name, base_name: p.base_name, variant_label: p.variant_label, category: p.category,
    price_cents: p.price_cents, eligible: p.eligible, active: p.active,
    image_url: p.image_path && supabase
      ? supabase.storage.from("product-photos").getPublicUrl(p.image_path).data.publicUrl
      : membership.is_demo ? demoProductImage(membership.business_id, p.name) : null,
  }));
  const categories = categoryResult?.error ? [...new Set(products.map((p) => p.category))] : (categoryResult?.data ?? []).map((c) => c.name);
  const hasSamples = products.some((p) => p.name.includes("(ejemplo)") || p.name.includes("(DEMO)"));

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-4xl text-tabaco">Catálogo</h1>
        <p className="mt-2 max-w-2xl leading-7 text-tabaco/75">
          Registra lo que vendes, sus tamaños y precios, y marca qué productos participan en el programa de fidelidad.
        </p>
      </div>
      {error ? <Notice tone="error" title="No se pudo cargar el catálogo." /> : null}
      {categoryResult?.error ? <Notice tone="error" title="No se pudieron cargar las categorías. Verifica la migración de catálogo." /> : null}
      {hasSamples ? (
        <Notice tone="info" title="Hay productos de demostración">
          Sus precios son ficticios. Reemplaza o desactiva los marcados “(ejemplo)” o “(DEMO)” antes de operar con datos reales.
        </Notice>
      ) : null}

      <SectionNav label="Secciones del catálogo" items={[{ href: "#lista-productos", label: "Productos" }, { href: "#nuevo-producto", label: "+ Nuevo producto" }, { href: "#categorias", label: "Categorías" }, { href: "#importar-catalogo", label: "Importar Excel" }]} />

      <CatalogList products={products} categories={categories} />

      <section id="nuevo-producto" className="workspace-card scroll-mt-24 p-5 sm:p-6">
        <h2 className="text-xl font-semibold text-tabaco">Agregar producto o variante</h2>
        <div className="mt-4">
          <ProductForm product={null} categories={categories} />
        </div>
      </section>
      <section id="categorias" className="scroll-mt-24"><CategoryManager categories={categories} /></section>
      <details id="importar-catalogo" className="workspace-card scroll-mt-24 p-5 sm:p-6"><summary className="cursor-pointer text-lg font-semibold text-slate-950">Importar catálogo desde Excel</summary>
        <div className="mt-5"><ProductImport existingNames={products.map((p) => p.name)} /></div></details>
    </div>
  );
}
