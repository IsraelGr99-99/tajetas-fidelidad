import { Chip } from "@/components/platform/Chip";
import { chargeExplanation, contractExplanation, contractView } from "@/domain/billing/status";
import type { Subscription } from "@/domain/subscription/subscription";
import type { OwnerBilling } from "@/lib/billing/owner";
import { formatDateTime, formatMxn } from "@/lib/format";
import { CheckoutButton, PortalButton, TermsForm } from "./BillingForms";

/** Pago del dueño (ADR-044). Todo lo que toca una tarjeta ocurre en páginas de Stripe. */
export function BillingSection({ businessId, businessName, subscription, billing }: { businessId: string; businessName: string; subscription: Subscription; billing: OwnerBilling }) {
  return (
    <section aria-labelledby="pago" className="workspace-card min-w-0 p-5 sm:p-7">
      <h2 id="pago" className="text-xl font-bold text-slate-950">Pago</h2>
      <div className="mt-4 space-y-4 leading-7 text-slate-700"><Content {...{ businessId, businessName, subscription, billing }} /></div>
    </section>
  );
}

function Content({ businessId, businessName, subscription, billing: { status: b, plan, configured, testMode } }: Parameters<typeof BillingSection>[0]) {
  if (!b) return <><Chip tone="neutral">Aún no disponible</Chip><p>No se pudo consultar tu información de pago. No se te cobró nada por abrir esta página.</p></>;
  const test = testMode ? <p className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm leading-6 text-amber-950"><strong>Modo de prueba.</strong> Los cobros son simulados: no uses una tarjeta real.</p> : null;

  if (b.block === "already_subscribed") {
    const view = contractView(b, subscription);
    const trouble = view === "trouble";
    const label = { ok: "Contratada", trouble: "Necesita tu atención", ending: "Cancelada, todavía funciona", ended: "Terminada", suspended: "En pausa", unknown: "Por confirmar" }[view];
    return <>
      {test}
      <Chip tone={view === "ok" ? "ok" : view === "unknown" ? "neutral" : "warn"}>{label}</Chip>
      <p>{contractExplanation(b, subscription)}</p>
      {configured && b.has_customer ? <>
        <PortalButton businessId={businessId} primary={trouble}>{trouble ? "Resolver mi pago en Stripe" : "Administrar mi pago en Stripe"}</PortalButton>
        <p className="text-sm leading-6">{view === "ending" ? "Ahí descargas tus recibos. Si cambias de idea antes de esa fecha, ahí mismo puedes quitar la cancelación."
          : view === "ended" || view === "suspended" ? "Ahí descargas tus recibos."
          : "Ahí cambias tu tarjeta, descargas tus recibos o cancelas. Si cancelas, todo funciona hasta el final de tu prueba o del periodo que ya pagaste."}</p>
      </> : <p>La administración del pago no está disponible en este momento. Tu acceso no cambia.</p>}
      {b.sync_failed ? <p className="text-sm leading-6">La última consulta a Stripe falló{b.synced_at ? `; estos datos son del ${formatDateTime(b.synced_at)}` : ""}. Lo volveremos a intentar.</p> : null}
    </>;
  }
  if (b.block === "courtesy") return <><Chip tone="ok">No necesitas pagar</Chip><p>Tu negocio está en cortesía, sin fecha de vencimiento.</p>{pastReceipts(businessId, b.has_customer && configured)}</>;
  if (b.block) return <><Chip tone="warn">En pausa</Chip><p>La plataforma suspendió este negocio. Mientras tanto no se puede contratar ni se cobran mensualidades nuevas.</p>{pastReceipts(businessId, b.has_customer && configured)}</>;
  if (!plan) return <><Chip tone="neutral">Aún no disponible</Chip><p>Todavía no se puede pagar desde aquí y no se te ha cobrado nada. No tenemos ningún dato de pago tuyo.</p></>;

  const charge = chargeExplanation(b.checkout_trial_end, subscription.trial_ends_at);
  return <>
    {test}
    <p className="break-words">Plan mensual para <strong className="text-slate-950">{businessName}</strong></p>
    <p className="text-3xl font-bold tabular-nums text-slate-950">{formatMxn(plan.amountCents)} <span className="text-base font-semibold text-slate-700">al mes{plan.taxInclusive === true ? ", impuestos incluidos" : plan.taxInclusive === false ? ", más impuestos" : ""}</span></p>
    <div className="rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-slate-900">
      <p className="font-bold">{charge.title}</p>
      <p className="mt-1 text-sm leading-6">{charge.detail}</p>
    </div>
    <ul className="list-disc space-y-1 pl-5 text-sm leading-6">
      <li>Solo tarjeta. La escribes en Stripe; nosotros nunca la vemos ni la guardamos.</li>
      <li>Se renueva sola cada mes hasta que canceles. Cancelas desde aquí cuando quieras.</li>
    </ul>
    {b.terms_accepted_at === null ? <>
      <p>Antes de continuar necesitamos tu aceptación. Se guardan la versión y la fecha.</p>
      <TermsForm businessId={businessId} />
    </> : <CheckoutButton businessId={businessId} chargeNow={charge.now} />}
    {pastReceipts(businessId, b.has_customer && b.remote_status !== null)}
  </>;
}

const pastReceipts = (businessId: string, show: boolean) => (show ? <PortalButton businessId={businessId}>Ver mis recibos en Stripe</PortalButton> : null);
