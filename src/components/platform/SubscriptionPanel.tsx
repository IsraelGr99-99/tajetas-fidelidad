import { setSubscriptionAction } from "@/actions/platform";
import { ACTION_LABELS, type PlatformSubscription, REDEEM_ONLY_DAYS, STATE_LABELS, STATE_TONES } from "@/domain/subscription/subscription";
import { formatDateTime } from "@/lib/format";
import { Chip } from "./Chip";
import { ConfirmAction } from "./ConfirmAction";
import { ReasonField } from "./ReasonField";

const HINT = "De 5 a 300 caracteres. Queda en la bitácora de la plataforma; el negocio no lo ve. No escribas datos personales.";

export function SubscriptionPanel({ businessId, subscription: s }: { businessId: string; subscription: PlatformSubscription }) {
  const dates = ([
    ["Fin de la prueba", s.status === "courtesy" ? null : s.trial_ends_at], ["Fin del periodo", s.current_period_end], ["Suspendida desde", s.suspended_at],
    ["Solo canje desde", s.redeem_from], ["Cerrada desde", s.closed_from],
  ] as const).filter((row): row is [typeof row[0], string] => row[1] !== null);
  const fields = (action: string) => ({ businessId, version: String(s.version), action });
  const suspended = s.suspended_at !== null;
  return (
    <div className="space-y-5">
      <Chip tone={STATE_TONES[s.state]}>{STATE_LABELS[s.state]}</Chip>
      {dates.length ? <dl className="grid gap-3 sm:grid-cols-2">
        {dates.map(([label, value]) => <div key={label}><dt className="text-sm text-slate-700">{label}</dt><dd className="font-bold text-slate-950"><time dateTime={value}>{formatDateTime(value)}</time></dd></div>)}
      </dl> : <p className="text-sm leading-6 text-slate-700">Acceso completo, sin fecha de vencimiento.</p>}
      {suspended && s.status === "courtesy" ? <p className="text-sm leading-6 text-slate-700">Debajo de la suspensión está en cortesía.</p> : null}

      {s.billing_managed ? <p className="text-sm leading-6 text-slate-700">Tiene una suscripción viva en Stripe. Para darle prueba o cortesía, cancélala primero en Stripe: si no, seguiría pagando por algo que ya es gratis.</p> : null}
      {!s.billing_managed && (s.status === "trial" || s.status === "courtesy") ? (
        <ConfirmAction key="extend" action={setSubscriptionAction} fields={fields("extend_trial")} trigger={s.status === "trial" ? "Extender prueba" : "Pasar a prueba"} title={s.status === "trial" ? "¿Extender la prueba?" : "¿Cambiar la cortesía por una prueba?"} confirm={s.status === "trial" ? "Sí, extender" : "Sí, pasar a prueba"}>
          <p>{s.status === "trial" ? "Los días se suman al final de la prueba. Si ya terminó, cuentan desde ahora." : "Dejará de tener acceso sin vencimiento: la prueba cuenta desde ahora."}{suspended ? " No quita la suspensión." : ""}</p>
          <ReasonField days hint={HINT} />
        </ConfirmAction>
      ) : null}
      {!s.billing_managed && s.status !== "courtesy" ? (
        <ConfirmAction key="courtesy" action={setSubscriptionAction} fields={fields("courtesy")} trigger="Dar cortesía" title="¿Dar cortesía sin vencimiento?" confirm="Sí, dar cortesía">
          <p>Tendrá acceso completo sin fecha de término.{suspended ? " No quita la suspensión." : ""}</p>
          <ReasonField hint={HINT} />
        </ConfirmAction>
      ) : null}
      {suspended ? (
        <ConfirmAction key="resume" action={setSubscriptionAction} fields={fields("resume")} trigger="Reactivar" title="¿Reactivar el negocio?" confirm="Sí, reactivar">
          <p>Vuelve al estado que le corresponde por sus fechas. Si su prueba ya venció, extiéndela también.{s.billing_managed ? " Sus mensualidades se reanudan en la siguiente fecha de cobro." : ""}</p>
          <ReasonField hint={HINT} />
        </ConfirmAction>
      ) : (
        <ConfirmAction key="suspend" action={setSubscriptionAction} fields={fields("suspend")} trigger="Suspender" title="¿Suspender el negocio?" confirm="Sí, suspender" danger>
          <p>De inmediato deja de sumar sellos, registrar clientes y cambiar su configuración. Sus clientes podrán canjear lo ya ganado durante {REDEEM_ONLY_DAYS} días; después se cierra.</p>
          {s.billing_managed ? <p>También se detienen sus mensualidades nuevas en Stripe. No se cancela la suscripción ni se reembolsa lo pagado.</p> : null}
          <p>No se borra nada y puedes reactivarlo.</p>
          <ReasonField hint={HINT} />
        </ConfirmAction>
      )}

      {s.history.length ? <div className="border-t border-slate-200 pt-4">
        <h3 className="text-sm font-bold text-slate-950">Últimos cambios</h3>
        <ul className="mt-2 space-y-3 text-sm leading-6 text-slate-700">
          {s.history.map((h) => <li key={h.at + h.action} className="break-words"><strong className="text-slate-950">{ACTION_LABELS[h.action ?? ""] ?? "Cambio"}</strong> · <time dateTime={h.at}>{formatDateTime(h.at)}</time><br />{h.reason}</li>)}
        </ul>
      </div> : null}
    </div>
  );
}
