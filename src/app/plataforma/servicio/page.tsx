import type { Metadata } from "next";
import Link from "next/link";
import { BillingOverviewCard } from "@/components/platform/BillingPanel";
import { Chip } from "@/components/platform/Chip";
import { FeedbackProvider } from "@/components/platform/Feedback";
import { SignupSwitch } from "@/components/platform/SignupSwitch";
import { billingOverviewSchema } from "@/domain/billing/status";
import { serviceRows, serviceStatusSchema, trialNoticesStatusSchema } from "@/domain/platform/service";
import { PLATFORM_BUSINESSES_PATH } from "@/domain/staff/routes";
import { billingConfig } from "@/lib/billing/stripe";
import { formatDateTime } from "@/lib/format";
import { readServiceFacts } from "@/lib/platform/service";
import { requirePlatformAdmin } from "@/lib/platform/session";
import { getSignupStatus } from "@/lib/signup";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Servicio" };

const requestTime = () => Date.now();

/** Qué está conectado y si la revisión diaria de cobros corre. Solo dice sí o no: nunca muestra una llave. */
export default async function PlatformServicePage() {
  await requirePlatformAdmin();
  const supabase = await createSupabaseServerClient();
  const [billing, service, notices, signups] = await Promise.all([supabase?.rpc("platform_billing_overview"), supabase?.rpc("platform_service_status"), supabase?.rpc("platform_trial_notices_status"), getSignupStatus()]);
  const overview = billingOverviewSchema.safeParse(billing?.data);
  const status = serviceStatusSchema.safeParse(service?.data);
  const trialNotices = trialNoticesStatusSchema.safeParse(notices?.data);
  const failed = status.success ? status.data.failed_events : null;

  return (
    <FeedbackProvider>
      <div className="space-y-6">
        <div>
          <h1 className="text-3xl text-tabaco sm:text-4xl">Servicio</h1>
          <p className="mt-2 max-w-2xl leading-7 text-tabaco/75">Qué está conectado y qué falta. Por seguridad, las llaves nunca se muestran aquí.</p>
        </div>

        <section aria-labelledby="conexiones" className="workspace-card p-5 sm:p-7">
          <h2 id="conexiones" className="text-xl font-bold text-slate-950">Conexiones</h2>
          <ul className="mt-2 divide-y divide-slate-200">
            {serviceRows(readServiceFacts(), trialNotices.success ? trialNotices.data : null).map((r) => (
              <li key={r.id} className="flex flex-col gap-2 py-4 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
                <div className="min-w-0"><p className="font-bold text-slate-950">{r.name}</p><p className="text-sm leading-6 text-slate-700">{r.detail}</p></div>
                <span className="shrink-0"><Chip tone={r.tone}>{r.status}</Chip></span>
              </li>
            ))}
          </ul>
        </section>

        <BillingOverviewCard overview={overview.success ? overview.data : null} mode={billingConfig()?.mode ?? "off"} now={requestTime()} />

        <section aria-labelledby="avisos-fallidos" className="workspace-card p-5 sm:p-7">
          <h2 id="avisos-fallidos" className="text-xl font-bold text-slate-950">Avisos de Stripe sin terminar</h2>
          {failed === null ? <p className="mt-2 leading-7 text-slate-700">No se pudo consultar. Actualiza la página en un momento.</p>
            : failed.length === 0 ? <p className="mt-2 leading-7 text-slate-700">Ninguno en los últimos 30 días.</p> : <>
              <p className="mt-2 leading-7 text-slate-700">Stripe los reintenta solo durante unos tres días. Si son más viejos, consulta Stripe desde el detalle del negocio.</p>
              <ul className="mt-3 divide-y divide-slate-200">
                {failed.map((e) => <li key={`${e.at}${e.type}`} className="py-3 text-sm leading-6 text-slate-700">
                  <p className="break-all font-mono font-semibold text-slate-950">{e.type}</p>
                  <p>{e.status === "failed" ? "Falló" : "Se quedó a medias"} · <time dateTime={e.at}>{formatDateTime(e.at)}</time> · {e.attempts} {e.attempts === 1 ? "intento" : "intentos"}</p>
                  {e.business_id ? <Link prefetch={false} href={`${PLATFORM_BUSINESSES_PATH}/${e.business_id}#cobro-negocio`} className="inline-flex min-h-11 max-w-full items-center break-words font-semibold text-[#2949da] underline underline-offset-4">{e.business_name}</Link> : <p>No se pudo ligar a ningún negocio.</p>}
                </li>)}
              </ul></>}
        </section>

        <SignupSwitch status={signups} />
      </div>
    </FeedbackProvider>
  );
}
