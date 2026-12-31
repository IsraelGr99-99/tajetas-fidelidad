import type { Metadata } from "next";
import { BusinessPoster } from "@/components/business/BusinessQr";
import { Notice } from "@/components/staff/OperationParts";
import { PLATFORM_PATH } from "@/domain/staff/routes";
import { readPlatformBusiness } from "@/lib/platform/business";
import { readPublicBusiness } from "@/lib/customer/business";
import { requirePlatformAdmin } from "@/lib/platform/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Cartel con código QR" };

export default async function PlatformPosterPage({ params }: { params: Promise<{ id: string }> }) {
  await requirePlatformAdmin();
  const result = await readPlatformBusiness((await params).id);
  if (!result.ok) return <Notice tone="error" title="No se pudo cargar el negocio"><p>{result.message}</p></Notice>;
  const b = result.business;
  const supabase = await createSupabaseServerClient();
  const profile = supabase ? await readPublicBusiness(supabase, b.slug).catch(() => null) : null;
  if (!profile) return <Notice tone="error" title="No se pudo leer la página del negocio. Actualiza la página." />;
  return <BusinessPoster slug={b.slug} profile={profile} backHref={`${PLATFORM_PATH}/negocios/${b.id}`} />;
}
