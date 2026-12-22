import "server-only";
import { notFound } from "next/navigation";
import { cache } from "react";
import { UNCONFIGURED_PROFILE, type BusinessProfile } from "@/domain/customer/business-profile";
import { isValidBusinessSlug } from "@/domain/customer/business-route";
import { createSupabaseServerClient } from "@/lib/supabase/server";

type Client = NonNullable<Awaited<ReturnType<typeof createSupabaseServerClient>>>;

const COLUMNS = `name, customer_enrollment_open, card_background_color, card_secondary_color, card_text_color, card_logo_path,
  brand_headline, brand_description, brand_cta, brand_terms, privacy_responsible, privacy_address, privacy_email` as const;

/** Lee la marca de un negocio por slug o id. Devuelve null si no existe; lanza si la consulta falla. */
export async function readBusinessProfile(supabase: Client, by: { slug: string } | { id: string }): Promise<BusinessProfile | null> {
  const [column, value] = "slug" in by ? ["slug", by.slug] : ["id", by.id];
  const { data, error } = await supabase.from("businesses").select(COLUMNS).eq(column, value).maybeSingle();
  if (error) throw new Error(`No se pudo leer el negocio (${error.code ?? "sin código"})`);
  if (!data) return null;
  return {
    theme: {
      businessName: data.name,
      background: data.card_background_color,
      secondary: data.card_secondary_color,
      text: data.card_text_color,
      logoUrl: data.card_logo_path ? supabase.storage.from("business-logos").getPublicUrl(data.card_logo_path).data.publicUrl : null,
    },
    brand: {
      headline: data.brand_headline, description: data.brand_description, cta: data.brand_cta, terms: data.brand_terms,
      privacyResponsible: data.privacy_responsible, privacyAddress: data.privacy_address, privacyEmail: data.privacy_email,
    },
    // Las RPC de alta lo vuelven a comprobar (ADR-033); aquí solo decide qué se muestra.
    enrollmentOpen: data.customer_enrollment_open === true,
    configured: true,
  };
}

/**
 * Negocio de una página pública, una consulta por petición. Un slug inválido o que no
 * existe da 404. Un fallo de la base NO es un 404: se lanza y lo muestra `error.tsx`.
 * Sin base configurada se devuelve una vista neutra que la página anuncia como tal.
 */
export const getCustomerBusiness = cache(async (slug: string): Promise<BusinessProfile> => {
  if (!isValidBusinessSlug(slug)) notFound();
  const supabase = await createSupabaseServerClient();
  if (!supabase) return UNCONFIGURED_PROFILE;
  return (await readBusinessProfile(supabase, { slug })) ?? notFound();
});
