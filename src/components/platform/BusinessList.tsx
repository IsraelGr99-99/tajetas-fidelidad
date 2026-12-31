import Link from "next/link";
import type { z } from "zod";
import type { platformListSchema } from "@/domain/platform/business";
import { PLATFORM_PATH } from "@/domain/staff/routes";
import { STATE_LABELS, STATE_TONES } from "@/domain/subscription/subscription";
import { formatDate } from "@/lib/format";
import { Chip } from "./Chip";

export type PlatformBusinessRow = z.infer<typeof platformListSchema>["businesses"][number];

export function BusinessList({ businesses }: { businesses: PlatformBusinessRow[] }) {
  return (
    <ul className="mt-4 space-y-3">
      {businesses.map((b) => (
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
  );
}
