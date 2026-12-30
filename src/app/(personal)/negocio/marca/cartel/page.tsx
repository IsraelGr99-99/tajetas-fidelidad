import type { Metadata } from "next";
import { BusinessPoster } from "@/components/business/BusinessQr";
import { Notice } from "@/components/staff/OperationParts";
import { publicTexts } from "@/domain/customer/business-profile";
import { readBusinessProfile } from "@/lib/customer/business";
import { requireCapability } from "@/lib/staff/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Cartel con código QR" };

export default async function BrandPosterPage() {
  const { membership } = await requireCapability("manage_campaigns");
  const supabase = await createSupabaseServerClient();
  const profile = supabase ? await readBusinessProfile(supabase, { id: membership.business_id }).catch(() => null) : null;
  if (!profile) return <Notice tone="error" title="No se pudo leer el negocio. Actualiza la página." />;
  const name = profile.theme.businessName;
  return <BusinessPoster slug={membership.business_slug} name={name} headline={publicTexts(name, profile.brand).headline} enrollmentOpen={profile.enrollmentOpen} backHref="/negocio/marca" />;
}
