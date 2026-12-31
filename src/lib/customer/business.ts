import "server-only";
import { notFound } from "next/navigation";
import { cache } from "react";
import { UNCONFIGURED_PROFILE, type BusinessProfile } from "@/domain/customer/business-profile";
import { type PublicBusiness, parsePublicRule } from "@/domain/customer/public-rule";
import { isValidBusinessSlug } from "@/domain/customer/business-route";
import { parseStampIcon } from "@/domain/loyalty/branding";
import { programStateSchema } from "@/domain/subscription/subscription";
import { createSupabaseServerClient } from "@/lib/supabase/server";

type Client = NonNullable<Awaited<ReturnType<typeof createSupabaseServerClient>>>;

const COLUMNS = `name, customer_enrollment_open, card_background_color, card_secondary_color, card_text_color, card_logo_path,
  card_wide_logo_path, card_cover_path, card_stamp_icon,
  brand_headline, brand_description, brand_cta, brand_terms, privacy_responsible, privacy_address, privacy_email` as const;

type BusinessRow = {
  name: string; customer_enrollment_open: boolean;
  card_background_color: string; card_secondary_color: string; card_text_color: string; card_logo_path: string | null;
  /** Faltan si la migración 20270107100000 no se ha aplicado. */
  card_wide_logo_path?: string | null; card_cover_path?: string | null; card_stamp_icon?: string;
  brand_headline: string | null; brand_description: string | null; brand_cta: string | null; brand_terms: string | null;
  privacy_responsible: string | null; privacy_address: string | null; privacy_email: string | null;
  /** Solo en `get_public_business`. */
  program?: unknown;
  rule?: unknown;
};

function toProfile(supabase: Client, data: BusinessRow): PublicBusiness {
  const image = (path?: string | null) => path ? supabase.storage.from("business-logos").getPublicUrl(path).data.publicUrl : null;
  return {
    rule: parsePublicRule(data.rule),
    theme: {
      businessName: data.name,
      background: data.card_background_color,
      secondary: data.card_secondary_color,
      text: data.card_text_color,
      logoUrl: image(data.card_logo_path),
      wideLogoUrl: image(data.card_wide_logo_path),
      coverUrl: image(data.card_cover_path),
      stampIcon: parseStampIcon(data.card_stamp_icon),
    },
    brand: {
      headline: data.brand_headline, description: data.brand_description, cta: data.brand_cta, terms: data.brand_terms,
      privacyResponsible: data.privacy_responsible, privacyAddress: data.privacy_address, privacyEmail: data.privacy_email,
    },
    // Las RPC de alta lo vuelven a comprobar (ADR-033); aquí solo decide qué se muestra.
    enrollmentOpen: data.customer_enrollment_open === true,
    program: programStateSchema.default("open").parse(data.program),
    configured: true,
  };
}

const readError = (error: { code?: string }) => new Error(`No se pudo leer el negocio (${error.code || "sin código"})`);

async function readRow(supabase: Client, column: "id" | "slug", value: string): Promise<PublicBusiness | null> {
  const { data, error } = await supabase.from("businesses").select(COLUMNS).eq(column, value).maybeSingle();
  if (error) throw readError(error);
  return data ? toProfile(supabase, data) : null;
}

/** Marca del negocio propio, para la consola. RLS solo deja leerlo a su personal. No trae la regla: esa sale de la lectura pública. */
export function readBusinessProfile(supabase: Client, businessId: string): Promise<BusinessProfile | null> {
  return readRow(supabase, "id", businessId);
}

/** Marca pública por enlace exacto. Null si no existe; lanza si la consulta falla. */
export async function readPublicBusiness(supabase: Client, slug: string): Promise<PublicBusiness | null> {
  const { data, error } = await supabase.rpc("get_public_business", { p_slug: slug });
  // PGRST202: la función aún no existe. Permite publicar la app antes que la migración
  // 20270101100000 (ADR-039); quitar cuando esté aplicada en todos los entornos.
  if (error?.code === "PGRST202") return readRow(supabase, "slug", slug);
  if (error) throw readError(error);
  if (data?.ok) return toProfile(supabase, data.business);
  if (data?.code === "not_found") return null;
  throw readError({});
}

/**
 * Negocio de una página pública, una consulta por petición. Un slug inválido o que no
 * existe da 404. Un fallo de la base NO es un 404: se lanza y lo muestra `error.tsx`.
 * Sin base configurada se devuelve una vista neutra que la página anuncia como tal.
 */
export const getCustomerBusiness = cache(async (slug: string): Promise<PublicBusiness> => {
  if (!isValidBusinessSlug(slug)) notFound();
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { ...UNCONFIGURED_PROFILE, rule: null };
  return (await readPublicBusiness(supabase, slug)) ?? notFound();
});
