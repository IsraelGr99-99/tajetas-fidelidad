import type { Metadata } from "next";
import Link from "next/link";
import { BillingOverviewCard } from "@/components/platform/BillingPanel";
import { BusinessList } from "@/components/platform/BusinessList";
import { BusinessSearch } from "@/components/platform/BusinessSearch";
import { FeedbackProvider } from "@/components/platform/Feedback";
import { SignupSwitch } from "@/components/platform/SignupSwitch";
import { Notice } from "@/components/staff/OperationParts";
import { billingOverviewSchema } from "@/domain/billing/status";
import { PLATFORM_PAGE_SIZE, platformErrorMessage, platformListSchema } from "@/domain/platform/business";
import { PLATFORM_PATH } from "@/domain/staff/routes";
import { STATE_LABELS, SUBSCRIPTION_STATES } from "@/domain/subscription/subscription";
import { billingConfig } from "@/lib/billing/stripe";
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

      <BusinessSearch query={query} state={state}>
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
          <BusinessList businesses={list.businesses} />
          {pages > 1 && page <= pages ? (
            <nav aria-label="Páginas de negocios" className="mt-5 flex items-center justify-between gap-3">
              {page > 1 ? <Link href={href(page - 1)} className="workspace-action-secondary">← Anterior</Link> : <span />}
              {page < pages ? <Link href={href(page + 1)} className="workspace-action-secondary">Siguiente →</Link> : <span />}
            </nav>
          ) : null}
        </section>
      )}
      </BusinessSearch>

      <BillingOverviewCard overview={overview.success ? overview.data : null} mode={billingConfig()?.mode ?? "off"} now={requestTime()} />

      <SignupSwitch status={signups} />
    </div>
    </FeedbackProvider>
  );
}

const requestTime = () => Date.now();
