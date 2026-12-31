import type { Metadata } from "next";
import Link from "next/link";
import { BusinessQrPanel } from "@/components/business/BusinessQr";
import { Notice } from "@/components/staff/OperationParts";
import { customerPaths } from "@/domain/customer/business-route";
import { readBusinessProfile, readPublicBusiness } from "@/lib/customer/business";
import { requireCapability } from "@/lib/staff/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { rpcErrorMessage } from "@/domain/loyalty/messages";
import { isPaused } from "@/domain/subscription/subscription";
import { BrandForm } from "./BrandForm";
import { EnrollmentSection } from "./EnrollmentSection";
import { PrivacyForm } from "./PrivacyForm";

export const metadata: Metadata = { title: "Marca y textos" };

export default async function BrandPage() {
  const { membership } = await requireCapability("manage_campaigns");
  const supabase = await createSupabaseServerClient();
  const [profile, published] = supabase ? await Promise.all([
    readBusinessProfile(supabase, membership.business_id).catch(() => null),
    readPublicBusiness(supabase, membership.business_slug).catch(() => null),
  ]) : [null, null];
  const paths = customerPaths(membership.business_slug);

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-4xl text-tabaco">Marca y textos</h1>
        <p className="mt-2 max-w-2xl leading-7 text-tabaco/75">
          Lo que tus clientes leen en tu página pública y en tu aviso de privacidad. El logotipo, los colores y las reglas del programa se cambian en{" "}
          <Link href="/negocio/programa" className="font-semibold text-blue-700 underline underline-offset-4">Programa</Link>.
        </p>
        <p className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-sm font-semibold text-blue-700">
          <Link href={paths.home} target="_blank" className="inline-flex min-h-11 items-center">Ver mi página pública ↗</Link>
          <Link href={paths.privacy} target="_blank" className="inline-flex min-h-11 items-center">Ver mi aviso de privacidad ↗</Link>
        </p>
      </div>
      {profile ? <>{!isPaused(membership.access) ? <BrandForm profile={profile} rule={published?.rule ?? null} />
          : membership.role === "owner" ? <PrivacyForm brand={profile.brand} />
          : <Notice tone="info" title="La marca no se puede cambiar por ahora"><p>{rpcErrorMessage("subscription_required", membership.role)}</p></Notice>}<EnrollmentSection profile={profile} isOwner={membership.role === "owner"} paused={isPaused(membership.access)} privacyHref={paths.privacy} /><BusinessQrPanel slug={membership.business_slug} name={profile.theme.businessName} enrollmentOpen={profile.enrollmentOpen} posterHref="/negocio/marca/cartel" /></> : <Notice tone="error" title="No pudimos abrir los textos de tu negocio. Actualiza la página; si sigue igual, escríbenos." />}
    </div>
  );
}
