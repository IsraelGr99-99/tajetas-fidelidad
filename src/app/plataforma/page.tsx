import type { Metadata } from "next";
import Link from "next/link";
import { BillingOverviewCard } from "@/components/platform/BillingPanel";
import { Chip } from "@/components/platform/Chip";
import { FeedbackProvider } from "@/components/platform/Feedback";
import { SignupSwitch } from "@/components/platform/SignupSwitch";
import { Notice } from "@/components/staff/OperationParts";
import { inputClass, labelClass } from "@/components/ui/form";
import { billingOverviewSchema } from "@/domain/billing/status";
import { PLATFORM_PAGE_SIZE, platformErrorMessage, platformListSchema } from "@/domain/platform/business";
import { PLATFORM_PATH } from "@/domain/staff/routes";
import { STATE_LABELS, STATE_TONES, SUBSCRIPTION_STATES } from "@/domain/subscription/subscription";
import { billingConfig } from "@/lib/billing/stripe";
import { formatDate } from "@/lib/format";
import { requirePlatformAdmin } from "@/lib/platform/session";
import { getSignupStatus } from "@/lib/signup";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Negocios" };

export default async function PlatformHomePage({ searchParams }: { searchParams: Promise<{ q?: string | string[]; estado?: string | string[]; pagina?: string | string[] }> }) {
  await requirePlatformAdmin();
  const params = await searchParams;
  const query = typeof params.q === "string" ? params.q.trim().slice(0, 120) : "";
  const state = SUBSCRIPTION_STATES.find((value) => value === params.estado) ?? null;
  const filtered = Boolean(query || state);
  const page = typeof params.pagina === "string" && /^[1-9]\d{0,3}$/.test(params.pagina) ? Number(params.pagina) : 1;

  const supabase = await createSupabaseServerClient();
  const [result, signups, billing] = await Promise.all([
    supabase?.rpc("platform_list_businesses", { p_search: query || null, p_limit: PLATFORM_PAGE_SIZE, p_offset: (page - 1) * PLATFORM_PAGE_SIZE, ...(state ? { p_state: state } : {}) }),
    getSignupStatus(),
    supabase?.rpc("platform_billing_overview"),
  ]);
  const overview = billingOverviewSchema.safeParse(billing?.data);
  const parsed = platformListSchema.safeParse(result?.data);
  const list = parsed.success ? parsed.data : null;
  const pages = list ? Math.max(1, Math.ceil(list.total / PLATFORM_PAGE_SIZE)) : 1;
  const href = (n: number) => `${PLATFORM_PATH}?${new URLSearchParams({ ...(query ? { q: query } : {}), ...(state ? { estado: state } : {}), pagina: String(n) })}`;

  return (
    <FeedbackProvider>
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl text-tabaco sm:text-4xl">Negocios</h1>
        <p className="mt-2 max-w-2xl leading-7 text-tabaco/75">Da de alta a cada cliente y revisa qué le falta para abrir. Aquí solo ves conteos: los datos de los clientes son de cada negocio.</p>
      </div>

      <form method="get" action={PLATFORM_PATH} role="search" className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="min-w-0 flex-1">
          <label htmlFor="q" className={labelClass}>Buscar por nombre o enlace</label>
          <input id="q" name="q" type="search" defaultValue={query} maxLength={120} className={inputClass} />
        </div>
        <div>
          <label htmlFor="estado" className={labelClass}>Suscripción</label>
          <select id="estado" name="estado" defaultValue={state ?? ""} className={inputClass}>
            <option value="">Todos los estados</option>
            {SUBSCRIPTION_STATES.map((value) => <option key={value} value={value}>{STATE_LABELS[value]}</option>)}
          </select>
        </div>
        <button type="submit" className="workspace-action-secondary">Buscar</button>
        {filtered ? <Link href={PLATFORM_PATH} className="workspace-action-secondary">Quitar filtros</Link> : null}
      </form>

      {!list ? (
        <Notice tone="error" title="No se pudo cargar la lista de negocios">
          <p>{platformErrorMessage((result?.data as { code?: string } | null)?.code)}</p>
        </Notice>
      ) : list.total === 0 ? (
        <div className="workspace-card p-6 sm:p-8">
          <h2 className="text-xl font-bold text-slate-950">{filtered ? "Ningún negocio coincide" : "Todavía no hay negocios"}</h2>
          <p className="mt-2 break-words leading-7 text-slate-700">{query ? `No encontramos «${query}» en nombres ni enlaces${state ? ` con estado «${STATE_LABELS[state]}»` : ""}. Prueba con menos letras.` : state ? `No hay negocios con estado «${STATE_LABELS[state]}».` : "Agrega el primero: tarda un par de minutos."}</p>
          {filtered ? null : <Link href={`${PLATFORM_PATH}/nuevo`} className="workspace-action mt-5">Agregar negocio</Link>}
        </div>
      ) : (
        <section aria-labelledby="resultados">
          <h2 id="resultados" className="text-sm font-semibold text-slate-700">{list.total} {list.total === 1 ? "negocio" : "negocios"}{pages > 1 ? ` · página ${page} de ${pages}` : ""}</h2>
          {list.businesses.length === 0 ? <p className="mt-4 leading-7 text-slate-700">Esta página ya no existe. <Link href={href(1)} className="font-semibold text-blue-700 underline underline-offset-4">Ir a la primera</Link></p> : null}
          <ul className="mt-4 space-y-3">
            {list.businesses.map((b) => (
              <li key={b.id} className="workspace-card p-5">
                <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
                  <div className="min-w-0">
                    {/* Sin precarga: cada apertura del detalle queda en la auditoría. */}
                    <Link prefetch={false} href={`${PLATFORM_PATH}/negocios/${b.id}`} className="inline-flex min-h-11 max-w-full items-center break-words text-lg font-bold text-[#2949da] underline-offset-4 hover:underline">{b.name}</Link>
                    <p className="text-sm text-slate-600 [overflow-wrap:anywhere]">/c/{b.slug} · desde el {formatDate(b.created_at)}</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {b.subscription ? <Chip tone={STATE_TONES[b.subscription.state]}>{STATE_LABELS[b.subscription.state]}</Chip> : null}
                    {b.is_demo ? <Chip tone="neutral">Demostración</Chip> : null}
                    <Chip tone={b.has_owner ? "ok" : "warn"}>{b.has_owner ? "Con dueño" : "Sin dueño"}</Chip>
                    <Chip tone={b.enrollment_open ? "ok" : "neutral"}>{b.enrollment_open ? "Registro abierto" : "Registro cerrado"}</Chip>
                  </div>
                </div>
                <dl className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-sm text-slate-700">
                  {[["Clientes activos", b.customers], ["Tarjetas", b.cards], ["Sucursales", b.branches]].map(([label, value]) => (
                    <div key={label} className="flex gap-1.5"><dt>{label}:</dt><dd className="font-bold tabular-nums text-slate-950">{value}</dd></div>
                  ))}
                </dl>
              </li>
            ))}
          </ul>
          {pages > 1 && page <= pages ? (
            <nav aria-label="Páginas de negocios" className="mt-5 flex items-center justify-between gap-3">
              {page > 1 ? <Link href={href(page - 1)} className="workspace-action-secondary">← Anterior</Link> : <span />}
              {page < pages ? <Link href={href(page + 1)} className="workspace-action-secondary">Siguiente →</Link> : <span />}
            </nav>
          ) : null}
        </section>
      )}

      <BillingOverviewCard overview={overview.success ? overview.data : null} mode={billingConfig()?.mode ?? "off"} now={requestTime()} />

      <SignupSwitch status={signups} />
    </div>
    </FeedbackProvider>
  );
}

const requestTime = () => Date.now();
