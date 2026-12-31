import type { Metadata } from "next";
import Link from "next/link";
import { Chip } from "@/components/platform/Chip";
import { FilterSelect } from "@/components/platform/FilterSelect";
import { Notice } from "@/components/staff/OperationParts";
import { inputClass, labelClass } from "@/components/ui/form";
import { AUDIT_KINDS, auditActor, type AuditEntry, auditHref, auditLogSchema, auditText, parseAuditQuery } from "@/domain/platform/audit";
import { platformErrorMessage } from "@/domain/platform/business";
import { PLATFORM_AUDIT_PATH, PLATFORM_BUSINESSES_PATH } from "@/domain/staff/routes";
import { formatDateTime } from "@/lib/format";
import { requirePlatformAdmin } from "@/lib/platform/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Bitácora" };

const PAGE = 30;

/** Solo lectura: nadie puede corregir ni borrar un renglón, tampoco desde aquí. */
export default async function PlatformAuditPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requirePlatformAdmin();
  const query = parseAuditQuery(await searchParams);
  const backwards = query.from !== null && query.to !== null && query.from > query.to;
  const supabase = await createSupabaseServerClient();
  // Con las fechas al revés se consulta sin ellas: así el resto de los filtros sigue disponible para corregir.
  const result = await supabase?.rpc("platform_audit_log", { p_kind: query.kind, p_actor: query.actor, p_business: query.business || null, p_from: backwards ? null : query.from, p_to: backwards ? null : query.to, p_before: query.before, p_limit: backwards ? 1 : PAGE });
  const parsed = auditLogSchema.safeParse(result?.data);
  const log = parsed.success ? parsed.data : null;
  const filtered = query.kind !== "changes" || Boolean(query.actor || query.business || query.from || query.to);
  const admins = (log?.admins ?? []).map((a) => ({ url: a.id, label: a.email ?? "Cuenta sin correo" }));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl text-tabaco sm:text-4xl">Bitácora</h1>
        <p className="mt-2 max-w-2xl leading-7 text-tabaco/75">Quién hizo qué desde este panel, cuándo y por qué. Nadie puede editarla ni borrarla. Las horas son del centro de México.</p>
      </div>

      <form method="get" action={PLATFORM_AUDIT_PATH} role="search" aria-label="Filtrar la bitácora" className="workspace-card grid gap-4 p-5 sm:grid-cols-2 lg:grid-cols-6">
        <div className="lg:col-span-2"><FilterSelect id="tipo" label="Qué mostrar" options={AUDIT_KINDS} value={AUDIT_KINDS.find((k) => k.code === query.kind)!.url} /></div>
        <div className="lg:col-span-2"><FilterSelect id="quien" label="Administrador" options={admins} value={query.actor ?? ""} empty="Todos" /></div>
        <div className="min-w-0 lg:col-span-2">
          <label htmlFor="negocio" className={labelClass}>Negocio (nombre o enlace)</label>
          <input id="negocio" name="negocio" type="search" defaultValue={query.business} maxLength={120} autoComplete="off" className={inputClass} />
        </div>
        {([["desde", "Desde el día", query.from], ["hasta", "Hasta el día", query.to]] as const).map(([id, label, value]) => (
          <div key={id} className="min-w-0 lg:col-span-2">
            <label htmlFor={id} className={labelClass}>{label}</label>
            <input id={id} name={id} type="date" defaultValue={value ?? ""} aria-invalid={backwards || undefined} aria-describedby={backwards ? "fechas-error" : undefined} className={inputClass} />
          </div>
        ))}
        <div className="flex flex-wrap items-end gap-3 lg:col-span-2">
          <button type="submit" className="workspace-action">Aplicar</button>
          {filtered ? <Link prefetch={false} href={PLATFORM_AUDIT_PATH} className="workspace-action-secondary">Quitar filtros</Link> : null}
        </div>
      </form>

      {backwards ? <div id="fechas-error"><Notice tone="error" title="Las fechas están al revés"><p>«Desde el día» debe ser anterior o igual a «Hasta el día».</p></Notice></div>
        : !log ? <Notice tone="error" title="No se pudo cargar la bitácora"><p>{platformErrorMessage((result?.data as { code?: string } | null)?.code)}</p></Notice>
        : log.entries.length === 0 ? (
          <div className="workspace-card p-6 sm:p-8">
            <h2 className="text-xl font-bold text-slate-950">{query.before ? "No hay nada más antiguo" : "Nada por aquí"}</h2>
            <p className="mt-2 leading-7 text-slate-700">{filtered ? "Ninguna acción coincide con estos filtros." : "Todavía no hay cambios hechos desde el panel."}</p>
          </div>
        ) : (
          <section aria-label="Acciones registradas">
            <ol className="workspace-card divide-y divide-slate-200 px-5 sm:px-6">{log.entries.map((e) => <Entry key={e.id} entry={e} />)}</ol>
            <nav aria-label="Páginas de la bitácora" className="mt-5 flex flex-wrap items-center justify-between gap-3">
              {query.before ? <Link prefetch={false} href={auditHref({ ...query, before: null })} className="workspace-action-secondary">← Volver a lo más reciente</Link> : <span />}
              {log.has_more ? <Link prefetch={false} href={auditHref({ ...query, before: log.entries.at(-1)!.id })} className="workspace-action-secondary">Más antiguas →</Link> : <span className="text-sm text-slate-700">No hay más antiguas.</span>}
            </nav>
          </section>
        )}
    </div>
  );
}

function Entry({ entry: e }: { entry: AuditEntry }) {
  const { title, detail } = auditText(e);
  return (
    <li className="grid gap-x-6 gap-y-1 py-4 sm:grid-cols-[11rem_minmax(0,1fr)]">
      <p className="text-sm leading-6 text-slate-700"><time dateTime={e.at}>{formatDateTime(e.at)}</time></p>
      <div className="min-w-0 text-sm leading-6 text-slate-700">
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-base font-bold text-slate-950">{title}{e.outcome === "success" ? null : <Chip tone="warn">{e.outcome === "error" ? "Falló" : "Rechazado"}</Chip>}</p>
        {e.business_id ? <p className="break-words">Negocio: {e.business_name ? <Link prefetch={false} href={`${PLATFORM_BUSINESSES_PATH}/${e.business_id}`} className="inline-flex min-h-11 items-center font-semibold text-[#2949da] underline underline-offset-4">{e.business_name}</Link> : "ya eliminado"}</p> : null}
        {detail ? <p className="break-words">{detail}</p> : null}
        {e.reason ? <p className="break-words"><span className="font-semibold text-slate-950">Motivo:</span> {e.reason}</p> : null}
        <p className="[overflow-wrap:anywhere]">Por: {auditActor(e)}</p>
      </div>
    </li>
  );
}
