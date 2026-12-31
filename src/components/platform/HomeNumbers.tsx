import Link from "next/link";
import { businessesHref, type BusinessQuery, type PlatformHome, settledTrials, STATE_DEFINITIONS, STATE_ORDER } from "@/domain/platform/overview";
import { STATE_LABELS } from "@/domain/subscription/subscription";

type Numbers = PlatformHome["numbers"];
const numberLink = "inline-flex min-h-11 min-w-11 items-center font-bold tabular-nums text-[#2949da] underline decoration-1 underline-offset-4 hover:decoration-2";

/** Cuatro cifras para responder «¿cómo voy?» de un vistazo. Cada una abre los negocios que cuenta. */
export function HomeSummary({ numbers: n, attention }: { numbers: Numbers; attention: number }) {
  const settled = settledTrials(n.trials);
  const tiles: { label: string; value: number; query: BusinessQuery; aside?: React.ReactNode; definition: string }[] = [
    { label: "Negocios", value: n.total, query: {}, definition: `Todos los registrados${n.demo ? `, con ${n.demo} de demostración` : ""}.` },
    { label: "Necesitan atención", value: attention, query: { filter: "attention" }, definition: "Tienen al menos un pendiente." },
    { label: "Altas en 7 días", value: n.signups.d7, query: { filter: "signup:7" }, definition: "Creados hoy o en los 6 días anteriores.",
      aside: <Link prefetch={false} href={businessesHref({ filter: "signup:30" })} className="inline-flex min-h-11 items-center text-sm font-semibold text-[#2949da] underline underline-offset-4">{n.signups.d30} en 30 días</Link> },
    { label: "Pruebas que contrataron", value: n.trials.contracted, query: { filter: "trial:contracted" }, definition: settled ? `De ${settled} que ya contrataron o terminaron.` : "Todavía no termina ninguna prueba." },
  ];
  return (
    <ul className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {tiles.map((t) => (
        <li key={t.label} className="workspace-card min-w-0 p-4 sm:p-5">
          <p className="text-sm font-bold leading-5 text-slate-950">{t.label}</p>
          <p className="flex flex-wrap items-center gap-x-4"><Link prefetch={false} href={businessesHref(t.query)} aria-label={`${t.label}: ${t.value}. Ver la lista`} className={`${numberLink} text-3xl`}>{t.value}</Link>{t.aside}</p>
          <p className="text-sm leading-5 text-slate-700">{t.definition}</p>
        </li>
      ))}
    </ul>
  );
}

function Rows({ rows }: { rows: { label: string; definition: string; value: number; query: BusinessQuery }[] }) {
  return (
    <ul className="divide-y divide-slate-200">
      {rows.map((r) => (
        <li key={r.label} className="flex items-start justify-between gap-4 py-2">
          <div className="min-w-0 py-1.5"><p className="font-bold leading-6 text-slate-950">{r.label}</p><p className="text-sm leading-5 text-slate-700">{r.definition}</p></div>
          {r.value ? <Link prefetch={false} href={businessesHref(r.query)} aria-label={`${r.label}: ${r.value}. Ver la lista`} className={`${numberLink} justify-end text-xl`}>{r.value}</Link>
            : <span className="inline-flex min-h-11 min-w-11 items-center justify-end text-xl font-bold tabular-nums text-slate-600">0</span>}
        </li>
      ))}
    </ul>
  );
}

export function StateBreakdown({ numbers: n }: { numbers: Numbers }) {
  // La base convierte «pago vencido» en gracia o solo canje; si algún día apareciera, se muestra para que la suma cuadre.
  const states = STATE_ORDER.filter((s) => s !== "past_due" || n.states.past_due);
  return (
    <section aria-labelledby="por-estado" className="workspace-card p-5 sm:p-6">
      <h2 id="por-estado" className="text-xl font-bold text-slate-950">Negocios por estado</h2>
      <p className="mt-1 text-sm leading-6 text-slate-700">Cada negocio está en un solo estado.</p>
      <Rows rows={states.map((s) => ({ label: STATE_LABELS[s], definition: STATE_DEFINITIONS[s], value: n.states[s] ?? 0, query: { state: s } }))} />
      <p className="flex justify-between border-t-2 border-slate-300 pt-3 font-bold text-slate-950"><span>Total</span><span className="text-xl tabular-nums">{n.total}</span></p>
    </section>
  );
}

export function TrialBreakdown({ trials: t }: { trials: Numbers["trials"] }) {
  return (
    <section aria-labelledby="pruebas" className="workspace-card p-5 sm:p-6">
      <h2 id="pruebas" className="text-xl font-bold text-slate-950">En qué acabaron las pruebas</h2>
      <Rows rows={[
        { label: "Contrataron", definition: "Registraron su tarjeta y Stripe confirmó la suscripción, aunque después hayan cancelado.", value: t.contracted, query: { filter: "trial:contracted" } },
        { label: "Terminaron sin contratar", definition: "Se les acabó el tiempo. Todavía pueden contratar.", value: t.lost, query: { filter: "trial:lost" } },
        { label: "Siguen en curso", definition: "Aún tienen días de prueba y no contratan.", value: t.running, query: { filter: "trial:running" } },
        { label: "Pasaron a cortesía", definition: "Tuvieron prueba y les diste cortesía.", value: t.other, query: { filter: "trial:other" } },
      ]} />
      <p className="mt-3 text-sm leading-6 text-slate-700">Aquí no hay ingresos: el precio del servicio todavía no está definido.</p>
    </section>
  );
}
