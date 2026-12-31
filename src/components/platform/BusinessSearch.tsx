"use client";

import Link from "next/link";
import { useState, type FormEvent, type ReactNode } from "react";
import { findBusinessByOwnerAction, type OwnerSearchResult } from "@/actions/platform";
import { inputClass, labelClass } from "@/components/ui/form";
import { PLATFORM_PATH } from "@/domain/staff/routes";
import { STATE_LABELS, SUBSCRIPTION_STATES } from "@/domain/subscription/subscription";
import { BusinessList } from "./BusinessList";

/**
 * Buscador del panel. Nombre y enlace van en la URL (se pueden compartir y recargar). Un correo no: se envía por POST
 * para que no quede en el historial ni en los registros, y sus resultados sustituyen a la lista.
 */
export function BusinessSearch({ query, state, children }: { query: string; state: string | null; children: ReactNode }) {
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
    <form method="get" action={PLATFORM_PATH} onSubmit={submit} role="search" className="flex flex-col gap-3 sm:flex-row sm:items-end">
      <div className="min-w-0 flex-1">
        <label htmlFor="q" className={labelClass}>Buscar por nombre, enlace o correo del dueño</label>
        <input id="q" name="q" type="search" defaultValue={query} maxLength={120} autoComplete="off" className={inputClass} />
      </div>
      <div>
        <label htmlFor="estado" className={labelClass}>Suscripción</label>
        <select id="estado" name="estado" defaultValue={state ?? ""} className={inputClass}>
          <option value="">Todos los estados</option>
          {SUBSCRIPTION_STATES.map((value) => <option key={value} value={value}>{STATE_LABELS[value]}</option>)}
        </select>
      </div>
      <button type="submit" disabled={busy} className="workspace-action-secondary">{busy ? "Buscando…" : "Buscar"}</button>
      {found ? <button type="button" onClick={() => setFound(null)} className="workspace-action-secondary">Quitar filtros</button>
        : query || state ? <Link href={PLATFORM_PATH} className="workspace-action-secondary">Quitar filtros</Link> : null}
    </form>
    <div aria-live="polite">
      {!found ? null : !found.ok ? <p role="alert" className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-sm leading-6 text-rose-950">{found.message}</p>
        : found.businesses.length === 0 ? <div className="workspace-card p-6 sm:p-8">
          <h2 className="text-xl font-bold text-slate-950">Ningún negocio coincide</h2>
          <p className="mt-2 leading-7 text-slate-700">Ningún dueño ni invitación pendiente empieza con ese correo. Escríbelo completo, o al menos hasta la arroba, y revisa el filtro de suscripción.</p>
        </div>
        : <section aria-labelledby="por-correo">
          <h2 id="por-correo" className="text-sm font-semibold text-slate-700">{found.total === 1 ? "1 negocio de ese correo" : `${found.total} negocios de ese correo${found.total > found.businesses.length ? `; se muestran ${found.businesses.length}` : ""}`}</h2>
          <BusinessList businesses={found.businesses} />
        </section>}
    </div>
    {found?.ok ? null : children}
  </>;
}
