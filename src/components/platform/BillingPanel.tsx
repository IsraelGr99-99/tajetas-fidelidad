import Link from "next/link";
import { refreshBusinessBillingAction, resolveBillingNoticeAction } from "@/actions/platform";
import { Chip } from "@/components/platform/Chip";
import { type BillingOverview, NOTICE_LABELS, type PlatformBilling, REMOTE_LABELS, reconcileIsLate, syncErrorMessage } from "@/domain/billing/status";
import { PLATFORM_PATH } from "@/domain/staff/routes";
import { formatDateTime } from "@/lib/format";
import { ActionButton } from "./ActionButton";

const EVENT_STATUS = { pending: "en proceso", done: "atendido", ignored: "no aplicaba", failed: "falló; Stripe lo reintenta" };
const when = (value: string) => <time dateTime={value}>{formatDateTime(value)}</time>;

/** Cobro de un negocio en Stripe: lo último que se supo, qué falló y qué hay que revisar. */
export function BillingPanel({ businessId, billing: b, suspended }: { businessId: string; billing: PlatformBilling | null; suspended: boolean }) {
  if (!b) return <p className="leading-7 text-slate-700">Este negocio nunca ha abierto una página de pago.</p>;
  const live = b.remote_status !== null && !["canceled", "incomplete_expired"].includes(b.remote_status);
  const rows: [string, React.ReactNode][] = [
    ["Suscripción en Stripe", b.subscription_id ? <span key="id" className="break-all font-mono text-sm">{b.subscription_id}</span> : "Ninguna guardada"],
    ...(b.first_charge_at ? [["Primer cobro", when(b.first_charge_at)] as [string, React.ReactNode]] : []),
    ["Última consulta correcta", b.synced_at ? when(b.synced_at) : "Ninguna"],
    ["Último aviso de Stripe", b.last_event ? <span key="ev" className="break-words">{b.last_event.type} · {when(b.last_event.at)} · {EVENT_STATUS[b.last_event.status]}</span> : "Ninguno"],
  ];
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap gap-2">
        <Chip tone={b.remote_status === "active" || b.remote_status === "trialing" ? "ok" : live ? "warn" : "neutral"}>{b.remote_status ? REMOTE_LABELS[b.remote_status] : "Sin contratar"}</Chip>
        {b.livemode ? null : <Chip tone="neutral">Modo de prueba</Chip>}
        {b.checkout_open ? <Chip tone="neutral">Página de pago abierta</Chip> : null}
      </div>
      {b.sync_error ? <p role="alert" className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-sm leading-6 text-rose-950"><strong>No se pudo sincronizar.</strong> {syncErrorMessage(b.sync_error)} El acceso del negocio no cambió.{b.sync_error_at ? <span className="block">{when(b.sync_error_at)}</span> : null}</p> : null}
      {suspended && live ? <p className="text-sm leading-6 text-slate-700">Suspendido: sus mensualidades nuevas se anulan en Stripe. Una factura emitida antes de suspender puede seguir intentándose; si no quieres cobrarla, anúlala en Stripe.</p> : null}
      {b.notices.length ? <ul className="space-y-3">
        {b.notices.map((n) => <li key={n.id} className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm leading-6 text-amber-950">
          <p>{NOTICE_LABELS[n.kind] ?? n.kind} <span className="whitespace-nowrap">{when(n.at)}</span></p>
          <ActionButton action={resolveBillingNoticeAction} fields={{ noticeId: String(n.id) }} pendingLabel="Guardando…">Marcar como revisado</ActionButton>
        </li>)}
      </ul> : null}
      <dl className="space-y-3">{rows.map(([label, value]) => <div key={label}><dt className="text-sm text-slate-700">{label}</dt><dd className="font-bold text-slate-950">{value}</dd></div>)}</dl>
      <ActionButton action={refreshBusinessBillingAction} fields={{ businessId }} pendingLabel="Consultando…">Consultar Stripe ahora</ActionButton>
    </div>
  );
}

/** Portada del panel: solo aparece cuando el cobro existe. */
export function BillingOverviewCard({ overview: o, mode, now }: { overview: BillingOverview | null; mode: "off" | "test" | "live"; now: number }) {
  const late = o !== null && mode !== "off" && reconcileIsLate(o.last_finished_at, now);
  return (
    <section aria-labelledby="cobro" className="workspace-card p-5 sm:p-7">
      <h2 id="cobro" className="text-xl font-bold text-slate-950">Cobro{mode === "test" ? ": modo de prueba" : mode === "live" ? ": activo" : ": sin configurar"}</h2>
      {!o ? <p className="mt-2 leading-7 text-slate-700">No se pudo consultar. Verifica que la migración de cobro esté aplicada.</p> : <div className="mt-2 space-y-4 leading-7 text-slate-700">
        {mode === "off" ? <p>Los dueños ven «Aún no disponible». Los pasos para conectarlo están en docs/cobros.md.</p>
          : <p>{o.accounts} {o.accounts === 1 ? "suscripción viva" : "suscripciones vivas"}. {o.last_finished_at ? <>Última conciliación: {when(o.last_finished_at)}.</> : "La conciliación nunca ha corrido."}</p>}
        {late ? <p role="note" className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm leading-6 text-amber-950"><strong>La conciliación diaria no ha terminado en más de un día.</strong> Si se perdió un aviso de Stripe, nadie lo está corrigiendo. Revisa la tarea programada del hosting.{o.last_error ? ` Último error: ${syncErrorMessage(o.last_error)}` : ""}</p> : null}
        {o.attention.length ? <div><h3 className="font-bold text-slate-950">Negocios por revisar</h3>
          <ul className="mt-1">{o.attention.map((a) => <li key={a.id}><Link prefetch={false} href={`${PLATFORM_PATH}/negocios/${a.id}#cobro-negocio`} className="inline-flex min-h-11 max-w-full items-center break-words font-semibold text-blue-700 underline underline-offset-4">{a.name}</Link><span className="block text-sm">{[a.sync_error ? syncErrorMessage(a.sync_error) : null, a.notices ? `${a.notices} ${a.notices === 1 ? "pendiente" : "pendientes"}` : null].filter(Boolean).join(" ")}</span></li>)}</ul></div> : null}
        {o.orphans.length ? <ul className="space-y-3">{o.orphans.map((n) => <li key={n.id} className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm leading-6 text-amber-950">
          <p>{NOTICE_LABELS[n.kind] ?? n.kind} <span className="break-all font-mono">{n.external_id}</span></p>
          <ActionButton action={resolveBillingNoticeAction} fields={{ noticeId: String(n.id) }} pendingLabel="Guardando…">Marcar como revisado</ActionButton>
        </li>)}</ul> : null}
      </div>}
    </section>
  );
}
