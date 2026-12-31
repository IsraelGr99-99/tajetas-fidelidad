import type { Metadata } from "next";
import Link from "next/link";
import { RewardTerms } from "@/components/loyalty/PendingRewards";
import { Notice } from "@/components/staff/OperationParts";
import { SectionNav } from "@/components/staff/SectionNav";
import { DEFAULT_CARD_THEME } from "@/domain/loyalty/branding";
import { isFirstRule, missingProgramData } from "@/domain/loyalty/campaign";
import { countOf, describeStampRule, stampsText } from "@/domain/loyalty/stamps";
import { rpcErrorMessage } from "@/domain/loyalty/messages";
import { isPaused } from "@/domain/subscription/subscription";
import { EMPTY_BRAND } from "@/domain/customer/business-profile";
import { businessQr } from "@/lib/business-qr";
import { readBusinessProfile, readPublicBusiness } from "@/lib/customer/business";
import { formatDateTime } from "@/lib/format";
import { requireCapability } from "@/lib/staff/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { CampaignForm } from "./CampaignForm";
import { CardThemeForm } from "./CardThemeForm";

export const metadata: Metadata = { title: "Programa" };
const VERSION_PAGE_SIZE = 8;

type Version = {
  id: string;
  campaign_id: string;
  version: number;
  name: string;
  reward_description: string;
  stamps_required: number;
  stamps_per_purchase: number;
  stamp_conditions: string | null;
  reward_conditions: string | null;
  reward_cap_max_cents: number | null;
  min_seconds_between_earns: number;
  max_earns_per_day: number;
  effective_from: string;
  change_reason: string | null;
};

export default async function CampaignPage({ searchParams }: { searchParams: Promise<{ pagina?: string }> }) {
  const rawPage = (await searchParams).pagina;
  const requestedPage = typeof rawPage === "string" && /^[1-9]\d{0,3}$/.test(rawPage) ? Number(rawPage) : 1;
  const { membership } = await requireCapability("manage_campaigns");
  const supabase = await createSupabaseServerClient();
  // La regla y los textos publicados: la vista previa enseña lo que ya ve el cliente.
  const [profile, published, qr] = await Promise.all([
    supabase ? readBusinessProfile(supabase, membership.business_id).catch(() => null) : null,
    supabase ? readPublicBusiness(supabase, membership.business_slug).catch(() => null) : null,
    businessQr(membership.business_slug),
  ]);
  const theme = profile?.theme ?? { ...DEFAULT_CARD_THEME, businessName: membership.business_name };
  const campaign = await supabase?.from("campaigns").select("id, name").eq("business_id", membership.business_id).eq("is_active", true).maybeSingle();
  const versions = campaign?.data
    ? await supabase
        ?.from("campaign_versions")
        .select(
          "id, campaign_id, version, name, reward_description, stamps_required, stamps_per_purchase, stamp_conditions, reward_conditions, reward_cap_max_cents, min_seconds_between_earns, max_earns_per_day, effective_from, change_reason",
        )
        .eq("campaign_id", campaign.data.id)
        .order("version", { ascending: false })
    : null;
  const list = (versions?.data ?? []) as Version[];
  const current = list[0];
  const paused = isPaused(membership.access);
  const first = isFirstRule(current);
  const missing = missingProgramData(current ?? null);
  const versionPages = Math.max(1, Math.ceil(list.length / VERSION_PAGE_SIZE));
  const versionPage = Math.min(requestedPage, versionPages);
  const visibleVersions = list.slice((versionPage - 1) * VERSION_PAGE_SIZE, versionPage * VERSION_PAGE_SIZE);

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-4xl text-tabaco">Programa</h1>
        <p className="mt-2 max-w-2xl leading-7 text-tabaco/75">
          Cada cambio crea una versión nueva; las anteriores no se modifican. Los sellos acumulados se conservan y las recompensas ya ganadas
          mantienen sus condiciones.
        </p>
        <p className="mt-3 text-sm"><Link href="/negocio/marca" className="font-semibold text-blue-700 underline underline-offset-4">Cambiar nombre, textos y datos de privacidad →</Link></p>
      </div>

      {paused ? <div id="programa-en-pausa"><Notice tone="info" title="Por ahora no puedes cambiar el diseño ni la regla">
        <p>{rpcErrorMessage("subscription_required", membership.role)} Aquí sigues viendo cómo quedaron.</p>
        {membership.role === "owner" ? <Link href="/negocio/suscripcion" className="inline-flex min-h-11 items-center font-semibold text-blue-700 underline underline-offset-4">Ver mi suscripción</Link> : null}
      </Notice></div> : null}

      <SectionNav label="Secciones del programa" stickyFrom="xl" items={[{ href: "#diseno-tarjeta", label: "Diseño de tarjeta" }, { href: "#vigente", label: "Regla actual" }, { href: "#editar-programa", label: "Cambiar regla" }, { href: "#historial-programa", label: "Historial" }]} />

      <div id="diseno-tarjeta" className="scroll-mt-24">{supabase && !profile ? <Notice tone="error" title="No pudimos abrir el diseño de tu tarjeta. Actualiza la página; si sigue igual, escríbenos." /> : <CardThemeForm initial={theme} context={{ rule: published?.rule ?? null, brand: profile?.brand ?? EMPTY_BRAND, qr: { svg: qr.svg, url: qr.url } }} locked={paused} />}</div>

      {!current ? (
        <Notice tone="error" title="No hay un programa activo." />
      ) : (
        <>
          {missing.length ? <Notice tone="info" title="Completa tu programa"><p>Falta: {missing.join(" y ")}. Escríbelo en «Cambiar la regla».</p></Notice> : null}
          <section aria-labelledby="vigente" className="scroll-mt-24 rounded-3xl bg-tabaco p-6 text-crema">
            <p className="bitacora text-mostaza">Versión {current.version} · vigente</p>
            <h2 id="vigente" className="mt-2 text-3xl">
              {current.name}
            </h2>
            <p className="mt-2 leading-7 text-crema/85">
              Al juntar {stampsText(current.stamps_required)}: {current.reward_description}. {describeStampRule(current.stamps_per_purchase)}. {current.min_seconds_between_earns ? `Espera de ${countOf(Math.round(current.min_seconds_between_earns / 60), "minuto", "minutos")} entre visitas y máximo` : "Sin espera entre visitas y máximo"} {countOf(current.max_earns_per_day, "visita", "visitas")} con sello al día.
            </p>
            <dl className="mt-4 grid gap-4 leading-6 sm:grid-cols-2">
              <div><dt className="text-sm font-semibold text-mostaza">Qué compras suman sello</dt><dd className="whitespace-pre-line break-words">{current.stamp_conditions ?? "Falta escribirlo."}</dd></div>
              <div><dt className="text-sm font-semibold text-mostaza">Condiciones de la recompensa</dt><dd>
                {current.reward_conditions || current.reward_cap_max_cents ? <RewardTerms conditions={current.reward_conditions} capCents={current.reward_cap_max_cents} /> : "Sin condiciones escritas."}
              </dd></div>
            </dl>
          </section>

          <section aria-labelledby="editar-programa" className="scroll-mt-24 rounded-3xl bg-papel p-6">
            <h2 id="editar-programa" className="text-2xl text-tabaco">
              Cambiar la regla
            </h2>
            <div className="mt-4">
              <CampaignForm
                first={first}
                locked={paused}
                current={{
                  campaignId: current.campaign_id,
                  name: current.name,
                  rewardDescription: current.reward_description,
                  stampsRequired: current.stamps_required,
                  stampsPerPurchase: current.stamps_per_purchase,
                  stampConditions: current.stamp_conditions,
                  rewardConditions: current.reward_conditions,
                  minSecondsBetweenEarns: current.min_seconds_between_earns,
                  maxEarnsPerDay: current.max_earns_per_day,
                }}
              />
            </div>
          </section>

          <section aria-labelledby="historial-programa" className="scroll-mt-24">
            <h2 id="historial-programa" className="text-2xl text-tabaco">
              Historial de versiones
            </h2>
            <ol className="mt-4 divide-y divide-tabaco/10 rounded-3xl bg-papel">
              {visibleVersions.map((v) => (
                <li key={v.id} className="flex flex-wrap justify-between gap-3 p-4 text-sm">
                  <span className="text-tabaco">
                    <strong>v{v.version}</strong> · {stampsText(v.stamps_required)}: {v.reward_description} · espera {Math.round(v.min_seconds_between_earns / 60)} min · máx.{" "}
                    {countOf(v.max_earns_per_day, "visita", "visitas")} al día
                    {v.change_reason ? <span className="block text-tabaco/75">Motivo: {v.change_reason}</span> : null}
                  </span>
                  <time dateTime={v.effective_from} className="text-tabaco/75">
                    {formatDateTime(v.effective_from)}
                  </time>
                </li>
              ))}
            </ol>
            {versionPages > 1 && <nav aria-label="Páginas del historial de versiones" className="mt-4 flex items-center justify-between gap-3 text-sm">
              {versionPage > 1 ? <Link href={`/negocio/programa?pagina=${versionPage - 1}#historial-programa`} className="font-semibold text-blue-700">← Anterior</Link> : <span />}
              <span>Página {versionPage} de {versionPages}</span>
              {versionPage < versionPages ? <Link href={`/negocio/programa?pagina=${versionPage + 1}#historial-programa`} className="font-semibold text-blue-700">Siguiente →</Link> : <span />}
            </nav>}
          </section>
        </>
      )}
    </div>
  );
}
