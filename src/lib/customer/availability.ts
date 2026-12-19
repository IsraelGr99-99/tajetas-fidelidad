import "server-only";
import { cache } from "react";
import { isValidBusinessSlug } from "@/domain/customer/business-route";
import { PILOT_BUSINESS_SLUG } from "@/lib/business";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/**
 * ¿El negocio acepta altas de clientes? Lo decide `businesses.customer_enrollment_open`
 * (ADR-033). Las RPC de alta lo vuelven a comprobar y responden `enrollment_closed`:
 * esta lectura solo sirve para mostrar el formulario o el aviso de registro cerrado.
 *
 * Si la consulta pública falla, el piloto conserva su formulario (igual que en
 * `getCustomerBusiness`); el resto se muestra cerrado. Abrir el alta no depende de
 * ninguna variable de entorno: `ENABLE_MULTI_BUSINESS_ENROLLMENT` ya no existe.
 */
export const customerEnrollmentOpen = cache(async (slug: string): Promise<boolean> => {
  if (!isValidBusinessSlug(slug)) return false;
  const supabase = await createSupabaseServerClient();
  if (!supabase) return slug === PILOT_BUSINESS_SLUG;
  const { data, error } = await supabase.from("businesses").select("customer_enrollment_open").eq("slug", slug).maybeSingle();
  if (error) return slug === PILOT_BUSINESS_SLUG;
  return data?.customer_enrollment_open === true;
});
