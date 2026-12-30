import type { Metadata } from "next";
import { BusinessPoster } from "@/components/business/BusinessQr";
import { Notice } from "@/components/staff/OperationParts";
import { publicTexts } from "@/domain/customer/business-profile";
import { PLATFORM_PATH } from "@/domain/staff/routes";
import { readPlatformBusiness } from "@/lib/platform/business";
import { requirePlatformAdmin } from "@/lib/platform/session";

export const metadata: Metadata = { title: "Cartel con código QR" };

export default async function PlatformPosterPage({ params }: { params: Promise<{ id: string }> }) {
  await requirePlatformAdmin();
  const result = await readPlatformBusiness((await params).id);
  if (!result.ok) return <Notice tone="error" title="No se pudo cargar el negocio"><p>{result.message}</p></Notice>;
  const b = result.business;
  const { headline } = publicTexts(b.name, { headline: b.brand_headline, description: null, cta: null });
  return <BusinessPoster slug={b.slug} name={b.name} headline={headline} enrollmentOpen={b.enrollment_open} backHref={`${PLATFORM_PATH}/negocios/${b.id}`} />;
}
