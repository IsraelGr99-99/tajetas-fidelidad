import type { Metadata } from "next";
import Link from "next/link";
import { BusinessList } from "@/components/platform/BusinessList";
import { BusinessSearch } from "@/components/platform/BusinessSearch";
import { Notice } from "@/components/staff/OperationParts";
import { PLATFORM_PAGE_SIZE, platformErrorMessage, platformListSchema } from "@/domain/platform/business";
import { BUSINESS_FILTERS, businessesHref, parseBusinessQuery } from "@/domain/platform/overview";
import { PLATFORM_PATH } from "@/domain/staff/routes";
import { STATE_LABELS } from "@/domain/subscription/subscription";
import { requirePlatformAdmin } from "@/lib/platform/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Negocios" };

const requestTime = () => Date.now();

export default async function PlatformBusinessesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requirePlatformAdmin();
  const query = parseBusinessQuery(await searchParams);
  const { q, state, filter, sort, page } = query;
  const filtered = Boolean(q || state || filter);
  const supabase = await createSupabaseServerClient();
  const result = await supabase?.rpc("platform_search_businesses", { p_search: q || null, p_state: state, p_filter: filter, p_sort: sort, p_limit: PLATFORM_PAGE_SIZE, p_offset: (page - 1) * PLATFORM_PAGE_SIZE });
  const parsed = platformListSchema.safeParse(result?.data);
  const list = parsed.success ? parsed.data : null;
  const pages = list ? Math.max(1, Math.ceil(list.total / PLATFORM_PAGE_SIZE)) : 1;
  const applied = [q ? `«${q}»` : null, state ? STATE_LABELS[state] : null, filter ? BUSINESS_FILTERS.find((f) => f.code === filter)!.label : null].filter(Boolean).join(" · ");

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl text-tabaco sm:text-4xl">Negocios</h1>
          <p className="mt-2 max-w-2xl leading-7 text-tabaco/75">Aquí solo ves conteos: los datos de los clientes son de cada negocio.</p>
        </div>
        <Link href={`${PLATFORM_PATH}/nuevo`} className="workspace-action">Agregar negocio</Link>
      </div>

      <BusinessSearch key={businessesHref({ ...query, page: 1 })} query={query} now={requestTime()}>
      {!list ? (
        <Notice tone="error" title="No se pudo cargar la lista de negocios">
          <p>{platformErrorMessage((result?.data as { code?: string } | null)?.code)}</p>
        </Notice>
      ) : list.total === 0 ? (
        <div className="workspace-card p-6 sm:p-8">
          <h2 className="text-xl font-bold text-slate-950">{filtered ? "Ningún negocio coincide" : "Todavía no hay negocios"}</h2>
          <p className="mt-2 break-words leading-7 text-slate-700">{filtered ? `Buscaste: ${applied}. Quita algún filtro o prueba con menos letras.` : "Agrega el primero: tarda un par de minutos."}</p>
          {filtered ? null : <Link href={`${PLATFORM_PATH}/nuevo`} className="workspace-action mt-5">Agregar negocio</Link>}
        </div>
      ) : (
        <section aria-labelledby="resultados">
          <h2 id="resultados" className="break-words text-sm font-semibold text-slate-700">{list.total} {list.total === 1 ? "negocio" : "negocios"}{applied ? ` · ${applied}` : ""}{pages > 1 ? ` · página ${page} de ${pages}` : ""}</h2>
          {list.businesses.length === 0 ? <p className="mt-4 leading-7 text-slate-700">Esta página ya no existe. <Link href={businessesHref({ ...query, page: 1 })} className="font-semibold text-blue-700 underline underline-offset-4">Ir a la primera</Link></p> : null}
          <BusinessList businesses={list.businesses} now={requestTime()} />
          {pages > 1 && page <= pages ? (
            <nav aria-label="Páginas de negocios" className="mt-5 flex items-center justify-between gap-3">
              {page > 1 ? <Link prefetch={false} href={businessesHref({ ...query, page: page - 1 })} className="workspace-action-secondary">← Anterior</Link> : <span />}
              {page < pages ? <Link prefetch={false} href={businessesHref({ ...query, page: page + 1 })} className="workspace-action-secondary">Siguiente →</Link> : <span />}
            </nav>
          ) : null}
        </section>
      )}
      </BusinessSearch>
    </div>
  );
}
