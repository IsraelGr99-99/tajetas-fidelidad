import type { Metadata } from "next";
import Link from "next/link";
import { NavGlyph, type NavIcon } from "@/components/staff/ConsoleNav";
import { can } from "@/domain/staff/permissions";
import { getBusinessSummary } from "@/lib/staff/summary";
import { requireStaff } from "@/lib/staff/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Inicio del espacio de trabajo" };

type Product = { id: string; active: boolean; eligible: boolean };

export default async function WorkspaceHome({ searchParams }: { searchParams: Promise<{ nuevo?: string }> }) {
  const { nuevo } = await searchParams;
  const { membership, activeBranch } = await requireStaff();
  const admin = can(membership.role, "manage_staff");
  const seesLedger = can(membership.role, "view_branch_ledger");
  const supabase = admin ? await createSupabaseServerClient() : null;
  const [catalogResult, campaignResult, summary] = supabase ? await Promise.all([
    supabase.rpc("admin_catalog", { p_business_id: membership.business_id }),
    supabase.from("campaigns").select("name").eq("business_id", membership.business_id).eq("is_active", true).maybeSingle(),
    getBusinessSummary(membership.business_id),
  ]) : [null, null, null];
  const catalog = catalogResult?.data?.ok && Array.isArray(catalogResult.data.products)
    ? (catalogResult.data.products as Product[]).filter((product) => product.active) : null;
  const eligible = catalog?.filter((product) => product.eligible).length ?? 0;
  const campaign = campaignResult && !campaignResult.error ? campaignResult.data : null;
  const next = !activeBranch
    ? { href: "/cuenta", label: "Elegir sucursal", detail: "Selecciona dónde vas a trabajar antes de registrar movimientos." }
    : admin && catalog === null
      ? { href: "/negocio/catalogo", label: "Revisar catálogo", detail: "No se pudieron consultar los productos. Revisa la conexión antes de operar." }
      : admin && eligible === 0
        ? { href: "/negocio/catalogo", label: "Preparar catálogo", detail: "Registra al menos un producto activo que sume sello." }
        : admin && campaignResult && !campaignResult.error && !campaign
          ? { href: "/negocio/programa", label: "Revisar programa", detail: "No hay una campaña activa para sumar sellos." }
          : { href: "/barra", label: "Escanear tarjeta", detail: "Registra la visita de un cliente o entrega su recompensa." };

  return <div className="space-y-7">
    {nuevo === "1" ? <p role="status" className="rounded-2xl border border-emerald-200 bg-emerald-50 px-5 py-4 text-sm font-semibold text-emerald-950">{membership.business_name} ya tiene un espacio de prueba. Configura su campaña y catálogo antes de invitar a clientes.</p> : null}
    <section className="workspace-card overflow-hidden border-[#dce6f4] bg-[linear-gradient(115deg,#fff_60%,#edf4ff)] p-6 sm:p-8">
      <p className="workspace-kicker">Inicio · {membership.business_name}</p>
      <h1 className="mt-2 max-w-2xl text-3xl text-[#14233b] sm:text-4xl">Tu programa de fidelidad, en un solo lugar.</h1>
      <p className="mt-3 max-w-2xl text-sm leading-6 text-slate-600">{activeBranch ? `Sucursal activa: ${activeBranch.name}.` : "Aún no has elegido una sucursal."} Empieza por la siguiente acción y usa el menú para consultar o configurar el negocio.</p>
      <div className="mt-6 flex flex-wrap items-center gap-3"><Link href={next.href} className="workspace-action">{next.label}<span aria-hidden="true">→</span></Link>
        <p className="max-w-md text-sm text-slate-600">{next.detail}</p></div>
    </section>

    {admin && <section aria-labelledby="actividad-titulo" className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3"><div><p className="workspace-kicker">Actividad del programa</p><h2 id="actividad-titulo" className="mt-1 text-2xl text-[#14233b]">Cómo va la fidelidad</h2></div>
        <Link href="/negocio" className="text-sm font-bold text-blue-700 hover:underline">Ver resumen <span aria-hidden="true">→</span></Link></div>
      {summary ? <dl className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <Figure label="Visitas hoy" value={summary.earns_today} />
        <Figure label="Visitas en 7 días" value={summary.earns_7d} />
        <Figure label="Canjes en 7 días" value={summary.redeems_7d} />
        <Figure label="Clientes activos" value={summary.customers_total} />
      </dl> : <p role="alert" className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">No se pudo consultar la actividad del programa. Intenta actualizar la página.</p>}
    </section>}

    <section aria-labelledby="flujo-titulo" className="space-y-4"><div><p className="workspace-kicker">Operación diaria</p><h2 id="flujo-titulo" className="mt-1 text-2xl text-[#14233b]">El recorrido de una visita</h2>
      <p className="mt-1 text-sm text-slate-600">Tres pasos, en el orden en que se atiende al cliente.</p></div>
      <ol className="grid gap-3 md:grid-cols-3">
        <FlowCard number="01" icon="loyalty" title="Escanear la tarjeta" description="Pide al cliente su código QR. El sistema reconoce si viene a sumar un sello o a canjear una recompensa." href="/barra" link="Ir a fidelidad" />
        <FlowCard number="02" icon="products" title="Confirmar el ticket" description="Captura el folio y los productos que compró. Solo los productos participantes pagados suman sello." href="/barra" link="Registrar visita" />
        <FlowCard number="03" icon="activity" title="Revisar movimientos" description={seesLedger ? "Consulta cada sello, canje y corrección con la persona que lo registró." : "Gerencia y administración revisan los movimientos; tú puedes seguir con el siguiente cliente."} href={seesLedger ? "/movimientos" : "/barra"} link={seesLedger ? "Ver movimientos" : "Siguiente cliente"} />
      </ol>
    </section>

    {admin && <section aria-labelledby="preparacion-titulo" className="space-y-4"><div><p className="workspace-kicker">Administración</p><h2 id="preparacion-titulo" className="mt-1 text-2xl text-[#14233b]">Preparación del programa</h2>
      <p className="mt-1 text-sm text-slate-600">Lo indispensable para sumar sellos. Los estados salen de los datos del servidor.</p></div>
      <div className="grid gap-3 sm:grid-cols-3">
        <SetupCard title="Catálogo" href="/negocio/catalogo" detail={catalog === null ? "No disponible en este entorno" : `${eligible} de ${catalog.length} productos activos suman sello`} ready={eligible > 0} icon="products" />
        <SetupCard title="Programa" href="/negocio/programa" detail={campaign ? campaign.name : campaignResult?.error ? "No se pudo consultar" : "Sin campaña activa"} ready={Boolean(campaign)} icon="campaign" />
        <SetupCard title="Equipo" href="/negocio/equipo" detail={summary ? `${summary.staff_active} persona${summary.staff_active === 1 ? "" : "s"} con acceso` : "No se pudo consultar"} ready={Boolean(summary?.staff_active)} icon="team" />
      </div></section>}
  </div>;
}

function Figure({ label, value }: { label: string; value: number }) {
  return <div className="workspace-card p-4"><dt className="text-sm font-semibold text-slate-600">{label}</dt><dd className="mt-1 text-3xl font-extrabold tracking-[-0.04em] tabular-nums text-slate-950">{value.toLocaleString("es-MX")}</dd></div>;
}

function FlowCard({ number, icon, title, description, href, link }: { number: string; icon: NavIcon; title: string; description: string; href: string; link: string }) {
  return <li className="workspace-card flex flex-col p-5"><div className="flex items-center justify-between"><span className="text-xs font-extrabold tracking-widest text-blue-600">{number}</span><span className="grid h-9 w-9 place-items-center rounded-lg bg-blue-50 text-blue-700"><NavGlyph name={icon} /></span></div>
    <h3 className="mt-4 text-lg text-[#14233b]">{title}</h3><p className="mt-2 flex-1 text-sm leading-6 text-slate-600">{description}</p><Link href={href} className="mt-5 text-sm font-bold text-blue-700 hover:underline">{link} <span aria-hidden="true">→</span></Link></li>;
}

function SetupCard({ title, href, detail, ready, icon }: { title: string; href: string; detail: string; ready: boolean; icon: NavIcon }) {
  return <Link href={href} className="workspace-card group flex items-start gap-3 p-4 transition hover:border-blue-300 hover:shadow-sm"><span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-slate-100 text-slate-700"><NavGlyph name={icon} /></span>
    <span><span className="block font-bold text-[#14233b] group-hover:text-blue-700">{title}</span><span className="mt-1 block text-xs leading-5 text-slate-600">{detail}</span><span className={`mt-2 inline-block rounded-full px-2 py-0.5 text-[0.65rem] font-bold ${ready ? "bg-emerald-50 text-emerald-800" : "bg-amber-50 text-amber-800"}`}>{ready ? "Configurado" : "Requiere atención"}</span></span></Link>;
}
