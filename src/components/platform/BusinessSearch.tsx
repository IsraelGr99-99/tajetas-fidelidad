"use client";

import Link from "next/link";
import { useState, type FormEvent, type ReactNode } from "react";
import { findBusinessByOwnerAction, type OwnerSearchResult } from "@/actions/platform";
import { inputClass, labelClass } from "@/components/ui/form";
import { BUSINESS_FILTERS, BUSINESS_SORTS, type parseBusinessQuery, STATE_ORDER } from "@/domain/platform/overview";
import { PLATFORM_BUSINESSES_PATH } from "@/domain/staff/routes";
import { STATE_LABELS } from "@/domain/subscription/subscription";
import { BusinessList } from "./BusinessList";
import { FilterSelect } from "./FilterSelect";

const STATES = STATE_ORDER.map((value) => ({ url: value, label: STATE_LABELS[value] }));

/**
 * Buscador del panel. Nombre y enlace van en la URL (se pueden compartir y recargar). Un correo no: se envía por POST
 * para que no quede en el historial ni en los registros, y sus resultados sustituyen a la lista.
 */
export function BusinessSearch({ query, now, children }: { query: ReturnType<typeof parseBusinessQuery>; now: number; children: ReactNode }) {
  const { q, state, filter, sort } = query;
  const narrowed = Boolean(state || filter || sort !== "newest");
  const [found, setFound] = useState<OwnerSearchResult | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    const data = new FormData(event.currentTarget);
    if (!String(data.get("q") ?? "").includes("@")) return setFound(null);
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setFound(await findBusinessByOwnerAction(data).catch(() => ({ ok: false as const, message: "No hay conexión. Revisa tu internet e intenta de nuevo." })));
    setBusy(false);
  }

  return <>
    <form method="get" action={PLATFORM_BUSINESSES_PATH} onSubmit={submit} role="search" className="space-y-3">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="min-w-0 flex-1">
          <label htmlFor="q" className={labelClass}>Buscar por nombre, enlace o correo del dueño</label>
          <input id="q" name="q" type="search" defaultValue={q} maxLength={120} autoComplete="off" className={inputClass} />
        </div>
        <button type="submit" disabled={busy} className="workspace-action-secondary">{busy ? "Buscando…" : "Buscar"}</button>
        {found ? <button type="button" onClick={() => setFound(null)} className="workspace-action-secondary">Quitar filtros</button>
          : q || narrowed ? <Link href={PLATFORM_BUSINESSES_PATH} className="workspace-action-secondary">Quitar filtros</Link> : null}
      </div>
      <details open={narrowed} className="rounded-2xl border border-slate-200 bg-white/80">
        <summary className="min-h-11 cursor-pointer px-4 py-3 text-sm font-bold text-slate-900">Filtros y orden</summary>
        <div className="grid gap-4 border-t border-slate-200 p-4 sm:grid-cols-3">
          <FilterSelect id="estado" label="Suscripción" options={STATES} value={state ?? ""} empty="Todos los estados" />
          <FilterSelect id="ver" label="Mostrar" options={BUSINESS_FILTERS} value={BUSINESS_FILTERS.find((f) => f.code === filter)?.url ?? ""} empty="Todos los negocios" />
          <FilterSelect id="orden" label="Ordenar por" options={BUSINESS_SORTS} value={BUSINESS_SORTS.find((o) => o.code === sort)!.url} />
          <button type="submit" disabled={busy} className="workspace-action sm:col-start-1 sm:justify-self-start">Aplicar</button>
        </div>
      </details>
    </form>
    <div aria-live="polite">
      {!found ? null : !found.ok ? <p role="alert" className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-sm leading-6 text-rose-950">{found.message}</p>
        : found.businesses.length === 0 ? <div className="workspace-card p-6 sm:p-8">
          <h2 className="text-xl font-bold text-slate-950">Ningún negocio coincide</h2>
          <p className="mt-2 leading-7 text-slate-700">Ningún dueño ni invitación pendiente empieza con ese correo. Escríbelo completo, o al menos hasta la arroba, y revisa los filtros.</p>
        </div>
        : <section aria-labelledby="por-correo">
          <h2 id="por-correo" className="text-sm font-semibold text-slate-700">{found.total === 1 ? "1 negocio de ese correo" : `${found.total} negocios de ese correo${found.total > found.businesses.length ? `; se muestran ${found.businesses.length}` : ""}`}</h2>
          <BusinessList businesses={found.businesses} now={now} />
        </section>}
    </div>
    {found?.ok ? null : children}
  </>;
}
