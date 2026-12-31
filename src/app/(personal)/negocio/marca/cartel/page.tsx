import type { Metadata } from "next";
import { BusinessPoster } from "@/components/business/BusinessQr";
import { Notice } from "@/components/staff/OperationParts";
import { readPublicBusiness } from "@/lib/customer/business";
import { requireCapability } from "@/lib/staff/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Cartel con código QR" };

export default async function BrandPosterPage() {
  const { membership } = await requireCapability("manage_campaigns");
  const supabase = await createSupabaseServerClient();
  const profile = supabase ? await readPublicBusiness(supabase, membership.business_slug).catch(() => null) : null;
  if (!profile) return <Notice tone="error" title="No se pudo leer el negocio. Actualiza la página." />;
  return <BusinessPoster slug={membership.business_slug} profile={profile} backHref="/negocio/marca" />;
}
