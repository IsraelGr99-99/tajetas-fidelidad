"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { type StoredCost, storedCostsByName } from "@/domain/imports/catalog-costs";
import { rpcErrorMessage } from "@/domain/loyalty/messages";
import { getStaffSession } from "@/lib/staff/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/**
 * Importación del catálogo (owner/admin). El navegador ya interpretó el archivo;
 * aquí se vuelve a validar cada renglón y la base valida rol y empresa.
 */
export type ImportResult = { ok: boolean; message: string };

const network: ImportResult = { ok: false, message: "No se pudo contactar al servidor. Intenta de nuevo." };

const productRows = z
  .array(
    z.object({
      name: z.string().trim().min(2).max(60),
      variantLabel: z.string().trim().min(1).max(30).nullable(),
      category: z.string().trim().min(2).max(40),
      priceCents: z.number().int().min(0).max(1_000_000),
      eligible: z.boolean(),
      active: z.boolean(),
    }),
  )
  .min(1)
  .max(1000);

export async function importProductsAction(rows: unknown): Promise<ImportResult> {
  const parsed = productRows.safeParse(rows);
  if (!parsed.success) return { ok: false, message: "Los datos del archivo no son válidos." };
  const session = await getStaffSession();
  if (session.status !== "staff" || !["owner", "admin"].includes(session.membership.role)) {
    return { ok: false, message: rpcErrorMessage("forbidden") };
  }
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { ok: false, message: rpcErrorMessage("forbidden") };
  const businessId = session.membership.business_id;

  // Sin los costos vigentes no se importa: la RPC los reemplazaría por null.
  const current = await supabase.rpc("admin_catalog", { p_business_id: businessId });
  if (current.error) return network;
  if (!current.data?.ok) return { ok: false, message: rpcErrorMessage(current.data?.code) };
  const costOf = storedCostsByName(current.data.products as StoredCost[]);

  const { data, error } = await supabase.rpc("bulk_upsert_product_variants", {
    p_business_id: businessId,
    p_rows: parsed.data.map((r) => ({
      name: r.name,
      variant_label: r.variantLabel,
      category: r.category,
      price_cents: r.priceCents,
      cost_cents: costOf(r.name, r.variantLabel),
      eligible: r.eligible,
      active: r.active,
    })),
  });
  if (error) return network;
  if (!data?.ok) {
    return {
      ok: false,
      message: data?.code === "invalid_rows" ? "Algún renglón no es válido. Revisa la vista previa y vuelve a intentar." : rpcErrorMessage(data?.code),
    };
  }
  for (const path of ["/inicio", "/negocio/catalogo", "/barra"]) revalidatePath(path);
  return { ok: true, message: `Listo: ${data.inserted ?? 0} productos nuevos y ${data.updated ?? 0} actualizados.` };
}
