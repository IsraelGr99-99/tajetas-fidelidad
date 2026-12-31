import Link from "next/link";
import type { z } from "zod";
import type { platformListSchema } from "@/domain/platform/business";
import { attentionView, type Usage } from "@/domain/platform/overview";
import { PLATFORM_BUSINESSES_PATH } from "@/domain/staff/routes";
import { STATE_LABELS, STATE_TONES } from "@/domain/subscription/subscription";
import { formatDate } from "@/lib/format";
import { Chip } from "./Chip";

export type PlatformBusinessRow = z.infer<typeof platformListSchema>["businesses"][number];

/** Conteos de un negocio, iguales en la lista y en su detalle. */
export function usageRows(u: Usage): [string, React.ReactNode][] {
  return [["Clientes activos", u.customers], ["Sellos en 30 días", u.stamps_30d], ["Canjes en 30 días", u.redeems_30d],
    ["Última actividad", u.last_activity_at ? <time key="t" dateTime={u.last_activity_at}>{formatDate(u.last_activity_at)}</time> : "Ninguna"]];
}

export function BusinessList({ businesses, now }: { businesses: PlatformBusinessRow[]; now: number }) {
  return (
    <ul className="mt-4 space-y-3">
      {businesses.map((b) => (
        <li key={b.id} className="workspace-card p-5">
          <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
            <div className="min-w-0">
              {/* Sin precarga: cada apertura del detalle queda en la auditoría. */}
              <Link prefetch={false} href={`${PLATFORM_BUSINESSES_PATH}/${b.id}`} className="inline-flex min-h-11 max-w-full items-center break-words text-lg font-bold text-[#2949da] underline-offset-4 hover:underline">{b.name}</Link>
              <p className="text-sm text-slate-600 [overflow-wrap:anywhere]">/c/{b.slug} · desde el {formatDate(b.created_at)}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              {b.subscription ? <Chip tone={STATE_TONES[b.subscription.state]}>{STATE_LABELS[b.subscription.state]}</Chip> : <Chip tone="warn">Sin suscripción (cerrada)</Chip>}
              {b.is_demo ? <Chip tone="neutral">Demostración</Chip> : null}
              {b.has_owner ? null : <Chip tone="warn">Sin dueño</Chip>}
              <Chip tone={b.enrollment_open ? "ok" : "neutral"}>{b.enrollment_open ? "Registro abierto" : "Registro cerrado"}</Chip>
            </div>
          </div>
          <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-3 text-sm text-slate-700 sm:grid-cols-4">
            {usageRows(b.usage).map(([label, value]) => (
              <div key={label}><dt>{label}</dt><dd className="font-bold tabular-nums text-slate-950">{value}</dd></div>
            ))}
          </dl>
          {b.attention.length ? <ul className="mt-3 space-y-1 border-t border-slate-200 pt-3 text-sm leading-6 text-slate-800">
            {b.attention.map((a) => <li key={a.reason} className="flex gap-2"><span aria-hidden="true" className="font-bold text-amber-700">!</span><span className="min-w-0">{attentionView(a, now).title}</span></li>)}
          </ul> : null}
        </li>
      ))}
    </ul>
  );
}
