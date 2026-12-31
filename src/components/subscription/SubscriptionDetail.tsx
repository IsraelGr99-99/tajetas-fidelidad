import type { ReactNode } from "react";
import { Chip } from "@/components/platform/Chip";
import { GRACE_DAYS, REDEEM_ONLY_DAYS, STATE_LABELS, STATE_TONES, type Subscription, TRIAL_DAYS, ownerNotice, relevantDates, stagesAhead } from "@/domain/subscription/subscription";
import { formatDateTime } from "@/lib/format";

/** Estado y fechas para el dueño. `payment` es la sección de pago (`BillingSection`). */
export function SubscriptionDetail({ subscription: s, now, payment }: { subscription: Subscription; now: number; payment: ReactNode }) {
  const notice = ownerNotice(s, now);
  const visible = relevantDates(s);
  const ahead = stagesAhead(s);
  return (
    <div className="grid items-start gap-6 lg:grid-cols-2">
      <section aria-labelledby="estado" className="workspace-card min-w-0 p-5 sm:p-7">
        <h2 id="estado" className="text-xl font-bold text-slate-950">Estado</h2>
        <div className="mt-4"><Chip tone={STATE_TONES[s.state]}>{STATE_LABELS[s.state]}</Chip></div>
        {notice ? <><p className="mt-4 font-bold text-slate-950">{notice.title}.</p><p className="mt-1 leading-7 text-slate-700">{notice.detail}</p></>
          : <p className="mt-4 leading-7 text-slate-700">{s.state === "courtesy" ? "Tienes acceso completo, sin fecha de vencimiento." : "Tienes acceso completo."}</p>}
        {visible.length ? <dl className="mt-5 space-y-3 border-t border-slate-200 pt-5">
          {visible.map(([label, value]) => <div key={label}><dt className="text-sm text-slate-700">{label}</dt><dd className="font-bold text-slate-950"><time dateTime={value}>{formatDateTime(value)}</time></dd></div>)}
        </dl> : null}
        {visible.length ? <p className="mt-4 text-sm leading-6 text-slate-600">Horario del centro de México.</p> : null}
      </section>

      {payment}

      {ahead ? <section aria-labelledby="etapas" className="workspace-card min-w-0 p-5 sm:p-7 lg:col-span-2">
        <h2 id="etapas" className="text-xl font-bold text-slate-950">{ahead.title}</h2>
        <ol className={`mt-4 grid gap-4 text-sm leading-6 text-slate-700 ${ahead.first === "trial" ? "md:grid-cols-4" : ahead.first === "payment" ? "md:grid-cols-3" : "md:grid-cols-2"}`}>
          {ahead.first === "trial" ? <li><strong className="block text-slate-950">Prueba · {TRIAL_DAYS} días</strong>Todo funciona.</li> : null}
          {ahead.first !== "end" ? <li><strong className="block text-slate-950">Gracia · {GRACE_DAYS} días</strong>Todo sigue funcionando y te lo avisamos aquí.</li> : null}
          <li><strong className="block text-slate-950">Solo canje · {REDEEM_ONLY_DAYS} días</strong>Tus clientes canjean lo que ya ganaron. No se suman sellos, no entran clientes nuevos y no se cambia la configuración.</li>
          <li><strong className="block text-slate-950">Cerrado</strong>Tampoco se canjea. Tus datos se conservan y tus clientes pueden ver su tarjeta o eliminar sus datos.</li>
        </ol>
      </section> : null}
    </div>
  );
}
