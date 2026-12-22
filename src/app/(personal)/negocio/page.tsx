import type { Metadata } from "next";
import Link from "next/link";
import { NavGlyph, type NavIcon } from "@/components/staff/ConsoleNav";
import { Notice } from "@/components/staff/OperationParts";
import { activeCustomerLabel } from "@/domain/loyalty/customer-display";
import { formatDateTime } from "@/lib/format";
import { type LedgerRow, getLedger } from "@/lib/staff/ledger";
import { requireCapability } from "@/lib/staff/session";
import { getBusinessSummary } from "@/lib/staff/summary";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Resumen del negocio" };

const EVENT_LABEL: Record<LedgerRow["event_type"], string> = {
  earn: "Sello",
  reward_issued: "Recompensa emitida",
  redeem: "Canje",
  reverse: "Reverso",
  manual_adjustment: "Ajuste manual",
};

export default async function DashboardPage() {
  const { membership } = await requireCapability("manage_staff");
  const supabase = await createSupabaseServerClient();
  const [summary, activeCards, ledger] = await Promise.all([
    getBusinessSummary(membership.business_id),
    supabase?.from("loyalty_cards")
      .select("id, public_serial, created_at, customers!inner(display_name, status)", { count: "exact" })
      .eq("business_id", membership.business_id)
      .eq("customers.status", "active")
      .order("created_at", { ascending: false })
      .limit(5),
    getLedger(membership.business_id, null, null).catch(() => null),
  ]);
  const activeCardRows = activeCards?.error ? null : activeCards?.data ?? null;
  const activeCount = activeCards?.count ?? 0;
  const recent = ledger?.ok ? ledger.events.slice(0, 6) : null;

  return (
    <div className="space-y-6">
      <header>
        <p className="workspace-kicker">Resumen · {membership.business_name}</p>
        <h1 className="mt-1.5 text-3xl font-extrabold tracking-[-0.045em] text-slate-950 sm:text-[2.6rem] sm:leading-[1.05]">Resumen del programa</h1>
        <p className="mt-2 max-w-2xl text-[0.95rem] text-slate-600">Visitas, canjes y clientes de todas las sucursales, contados desde los movimientos registrados.</p>
      </header>

      <nav aria-label="Acciones de administración" className="flex flex-wrap gap-2">
        <QuickLink href="/negocio/clientes" icon="customers" label="Clientes" />
        <QuickLink href="/negocio/programa" icon="campaign" label="Programa y tarjeta" />
        <QuickLink href="/negocio/catalogo" icon="products" label="Catálogo" />
      </nav>

      {summary ? (
        <>
          <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Kpi label="Visitas hoy" value={summary.earns_today} hint="Sellos registrados hoy" strong />
            <Kpi label="Visitas" value={summary.earns_7d} hint="Últimos 7 días" />
            <Kpi label="Canjes" value={summary.redeems_7d} hint="Últimos 7 días" />
            <Kpi label="Clientes nuevos" value={summary.customers_new_7d} hint="Últimos 7 días" />
          </dl>
          <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Kpi label="Clientes activos" value={summary.customers_total} hint="Total vigente" />
            <Kpi label="Recompensas pendientes" value={summary.rewards_outstanding} hint="Emitidas y sin canjear" />
            <Kpi label="Reversos" value={summary.reversals_7d} hint="Últimos 7 días" />
            <Kpi label="Personal activo" value={summary.staff_active} hint="Con acceso al negocio" />
          </dl>
        </>
      ) : <Notice tone="error" title="No se pudo consultar la actividad del programa. Intenta actualizar la página." />}

      <div className="grid gap-6 lg:grid-cols-2 lg:items-start">
        <section id="clientes-activos" aria-labelledby="clientes-activos-title" className="workspace-card scroll-mt-24 p-5 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <PanelHead id="clientes-activos-title" kicker="Fidelidad · total histórico" title="Clientes con tarjeta activa" text={`Clientes vigentes de ${membership.business_name}; no depende del periodo.`} />
            <Link href="/negocio/clientes" className="workspace-action-secondary min-h-10 px-4">Ver todos →</Link>
          </div>
          {activeCardRows === null ? (
            <p role="alert" className="mt-4 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">No se pudo consultar el padrón de fidelidad. Intenta actualizar la página.</p>
          ) : (
            <div className="mt-5">
              <p className="text-5xl font-extrabold tracking-[-0.04em] tabular-nums text-slate-950" aria-label={`${activeCount} clientes con tarjeta activa`}>{activeCount}</p>
              {activeCardRows.length ? (
                <ul className="mt-4 grid gap-2 sm:grid-cols-2">
                  {activeCardRows.map((card) => (
                    <li key={card.id} className="rounded-2xl border border-slate-100 bg-slate-50/70 px-3.5 py-2.5 text-sm text-slate-600">
                      <span className="block font-semibold text-slate-950">{activeCustomerLabel(card.customers, card.public_serial)}</span>
                      <span>Alta {formatDateTime(card.created_at)}</span>
                    </li>
                  ))}
                </ul>
              ) : <EmptyState text="Aún no hay clientes con tarjeta activa. Comparte el QR de tu programa para que se registren." action={{ href: "/negocio/programa", label: "Ir a Programa" }} />}
            </div>
          )}
        </section>

        <section aria-labelledby="movimientos-recientes" className="workspace-card p-5 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <PanelHead id="movimientos-recientes" kicker="Todas las sucursales" title="Movimientos recientes" />
            <Link href="/movimientos?todas=1" className="workspace-action-secondary min-h-10 px-4">Ver todos →</Link>
          </div>
          {recent === null ? (
            <p role="alert" className="mt-4 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">No se pudieron consultar los movimientos. Intenta actualizar la página.</p>
          ) : recent.length ? (
            <ul className="mt-4 divide-y divide-slate-100">
              {recent.map((event) => (
                <li key={event.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                  <span className="min-w-0"><span className="font-semibold text-slate-900">{EVENT_LABEL[event.event_type]}</span><span className="text-slate-600"> · {event.customer_label}{event.branch_name ? ` · ${event.branch_name}` : ""}</span></span>
                  <time dateTime={event.occurred_at} className="tabular-nums text-slate-500">{formatDateTime(event.occurred_at)}</time>
                </li>
              ))}
            </ul>
          ) : <EmptyState text="Aún no hay movimientos. Aparecerán con la primera visita." action={{ href: "/barra", label: "Registrar una visita" }} />}
        </section>
      </div>
    </div>
  );
}

function PanelHead({ id, kicker, title, text }: { id: string; kicker: string; title: string; text?: string }) {
  return (
    <div className="min-w-0">
      <p className="workspace-kicker">{kicker}</p>
      <h2 id={id} className="mt-1 text-xl font-bold tracking-[-0.03em] text-slate-950 sm:text-2xl">{title}</h2>
      {text ? <p className="mt-1 max-w-2xl text-sm leading-6 text-slate-600">{text}</p> : null}
    </div>
  );
}

function QuickLink({ href, icon, label }: { href: string; icon: NavIcon; label: string }) {
  return (
    <Link href={href} className="group inline-flex min-h-11 items-center gap-2.5 rounded-full border border-slate-200/80 bg-white/80 py-1.5 pl-1.5 pr-4 text-sm font-semibold text-slate-800 shadow-[0_6px_16px_-12px_rgb(11_18_32/.4)] transition hover:-translate-y-px hover:border-slate-300 hover:bg-white">
      <span aria-hidden="true" className="grid h-8 w-8 place-items-center rounded-full bg-slate-100 text-slate-600 transition group-hover:bg-[#2949da] group-hover:text-white">
        <NavGlyph name={icon} className="h-4 w-4" />
      </span>
      {label}
      <span aria-hidden="true" className="text-slate-400 transition group-hover:translate-x-0.5 group-hover:text-[#2949da]">→</span>
    </Link>
  );
}

function EmptyState({ text, action }: { text: string; action?: { href: string; label: string } }) {
  return (
    <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-dashed border-slate-200 bg-slate-50/60 px-4 py-4 text-sm text-slate-600">
      <p>{text}</p>
      {action ? <Link href={action.href} className="inline-flex min-h-10 items-center rounded-full bg-white px-4 font-semibold text-[#2949da] shadow-sm ring-1 ring-slate-200 hover:ring-[#2949da]/40">{action.label} →</Link> : null}
    </div>
  );
}

function Kpi({ label, value, hint, strong }: { label: string; value: number; hint: string; strong?: boolean }) {
  return (
    <div className={`rounded-[1.5rem] p-5 ${strong ? "bg-slate-950 bg-[radial-gradient(circle_at_100%_0%,rgb(41_73_218/.55),transparent_60%)] text-white shadow-[0_24px_48px_-28px_rgb(11_18_32/.8)]" : "workspace-card"}`}>
      <dt className={`text-sm font-semibold ${strong ? "text-white/70" : "text-slate-500"}`}>{label}</dt>
      <dd className={`mt-2 text-[1.65rem] font-extrabold tracking-[-0.04em] tabular-nums sm:text-3xl ${strong ? "text-white" : "text-slate-950"}`}>{value.toLocaleString("es-MX")}</dd>
      <dd className={`mt-1 text-xs ${strong ? "text-white/65" : "text-slate-500"}`}>{hint}</dd>
    </div>
  );
}
