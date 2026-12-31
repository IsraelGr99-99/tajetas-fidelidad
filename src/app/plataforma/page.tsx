import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AttentionList } from "@/components/platform/AttentionList";
import { HomeSummary, StateBreakdown, TrialBreakdown } from "@/components/platform/HomeNumbers";
import { Notice } from "@/components/staff/OperationParts";
import { reconcileIsLate } from "@/domain/billing/status";
import { platformErrorMessage } from "@/domain/platform/business";
import { ATTENTION_REASONS, businessesHref, parseBusinessQuery, platformHomeSchema, REASON_LABELS } from "@/domain/platform/overview";
import { PLATFORM_PATH, PLATFORM_SERVICE_PATH } from "@/domain/staff/routes";
import { billingConfig } from "@/lib/billing/stripe";
import { formatDateTime } from "@/lib/format";
import { requirePlatformAdmin } from "@/lib/platform/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Inicio" };

const requestTime = () => Date.now();

/** Portada: cómo va el negocio y a quién hay que atender hoy (ADR-047). */
export default async function PlatformHomePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requirePlatformAdmin();
  const params = await searchParams;
  // La lista vivía aquí: los enlaces guardados con búsqueda siguen sirviendo.
  if (params.q || params.estado || params.pagina) redirect(businessesHref(parseBusinessQuery(params)));

  const supabase = await createSupabaseServerClient();
  const result = await supabase?.rpc("platform_home");
  const parsed = platformHomeSchema.safeParse(result?.data);
  if (!parsed.success) {
    return (
      <div className="space-y-6">
        <h1 className="text-3xl text-tabaco sm:text-4xl">Inicio</h1>
        <Notice tone="error" title="No se pudo cargar el resumen"><p>{platformErrorMessage((result?.data as { code?: string } | null)?.code)}</p></Notice>
        <Link href={businessesHref()} className="workspace-action-secondary">Ver la lista de negocios</Link>
      </div>
    );
  }
  const { numbers, attention, orphan_notices, orphan_events, last_reconciled_at } = parsed.data;
  const now = requestTime();
  const service = [
    billingConfig() && reconcileIsLate(last_reconciled_at, now) ? { title: "La revisión diaria de cobros no ha corrido", detail: `${last_reconciled_at ? `Terminó por última vez el ${formatDateTime(last_reconciled_at).replace(/\.?$/, ".")}` : "Nunca ha terminado."} Si se perdió un aviso de Stripe, nadie lo está corrigiendo.` } : null,
    orphan_notices ? { title: orphan_notices === 1 ? "1 aviso de cobro sin negocio" : `${orphan_notices} avisos de cobro sin negocio`, detail: "Stripe reportó algo que no corresponde a ningún negocio. Puede haber un cobro sin servicio." } : null,
    orphan_events ? { title: orphan_events === 1 ? "1 aviso de Stripe falló" : `${orphan_events} avisos de Stripe fallaron`, detail: orphan_events === 1 ? "No se pudo procesar ni ligar a un negocio." : "No se pudieron procesar ni ligar a un negocio." } : null,
  ].filter((v) => v !== null);
  const reasons = ATTENTION_REASONS.filter((r) => attention.reasons[r]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <h1 className="text-3xl text-tabaco sm:text-4xl">Inicio</h1>
        <Link href={`${PLATFORM_PATH}/nuevo`} className="workspace-action">Agregar negocio</Link>
      </div>

      <HomeSummary numbers={numbers} attention={attention.total} />

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <section aria-labelledby="atencion" className="workspace-card p-5 sm:p-6">
          <h2 id="atencion" className="text-xl font-bold text-slate-950">Necesitan tu atención</h2>
          {service.length ? <ul className="mt-4 space-y-3">
            {service.map((s) => <li key={s.title} className="flex flex-col gap-3 rounded-2xl border border-l-4 border-slate-200 border-l-amber-500 bg-white p-4 sm:flex-row sm:items-center sm:justify-between sm:gap-5">
              <div className="min-w-0"><p className="font-bold text-slate-950">{s.title}</p><p className="text-sm leading-6 text-slate-700">{s.detail}</p></div>
              <Link prefetch={false} href={`${PLATFORM_SERVICE_PATH}#cobro`} className="workspace-action-secondary shrink-0">Ver el servicio</Link>
            </li>)}
          </ul> : null}
          {attention.total ? <>
            <p className="mt-2 text-sm leading-6 text-slate-700">{service.length ? "Negocios, primero" : "Primero"} lo más urgente.{attention.total > attention.items.length ? ` Estos son ${attention.items.length} de ${attention.total} negocios.` : ""}</p>
            <div className="mt-4"><AttentionList items={attention.items} now={now} /></div>
            <h3 className="mt-6 text-sm font-bold text-slate-950">Ver por motivo</h3>
            <ul className="mt-2 flex flex-wrap gap-2">
              {reasons.map((r) => <li key={r}><Link prefetch={false} href={businessesHref({ filter: `attention:${r}` })} className="inline-flex min-h-11 items-center gap-2 rounded-full border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-900 hover:border-slate-500">{REASON_LABELS[r]} <span className="font-bold tabular-nums">{attention.reasons[r]}</span></Link></li>)}
            </ul>
          </> : service.length ? <p className="mt-4 leading-7 text-slate-700">Ningún negocio tiene pendientes.</p>
            : <p className="mt-2 leading-7 text-slate-700">Nada por ahora: ningún negocio tiene pagos, pruebas ni accesos pendientes.</p>}
        </section>

        <div className="space-y-6">
          <StateBreakdown numbers={numbers} />
          <TrialBreakdown trials={numbers.trials} />
        </div>
      </div>
    </div>
  );
}
