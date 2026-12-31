import type { Metadata } from "next";
import Link from "next/link";
import { NavGlyph, type NavIcon } from "@/components/staff/ConsoleNav";
import { BackupDeviceInvite } from "@/components/staff/MfaDevices";
import { missingProgramData } from "@/domain/loyalty/campaign";
import { missingPrivacyData } from "@/domain/customer/business-profile";
import { can } from "@/domain/staff/permissions";
import { getBusinessSummary } from "@/lib/staff/summary";
import { readBusinessProfile } from "@/lib/customer/business";
import { requireStaff } from "@/lib/staff/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Inicio del espacio de trabajo" };

export default async function WorkspaceHome({ searchParams }: { searchParams: Promise<{ nuevo?: string }> }) {
  const { nuevo } = await searchParams;
  const { membership, activeBranch } = await requireStaff();
  const admin = can(membership.role, "manage_staff");
  const seesLedger = can(membership.role, "view_branch_ledger");
  const supabase = admin ? await createSupabaseServerClient() : null;
  const [programResult, summary, profile] = supabase ? await Promise.all([
    supabase.from("campaigns").select("name, campaign_versions(reward_description, stamp_conditions)")
      .eq("business_id", membership.business_id).eq("is_active", true)
      .order("version", { referencedTable: "campaign_versions", ascending: false }).limit(1, { referencedTable: "campaign_versions" }).maybeSingle(),
    getBusinessSummary(membership.business_id),
    readBusinessProfile(supabase, membership.business_id).catch(() => null),
  ]) : [null, null, null];
  const programKnown = Boolean(programResult && !programResult.error);
  const program = programResult?.data?.campaign_versions[0] ?? null;
  const missing = programKnown ? missingProgramData(program) : [];
  const privacyMissing = profile ? missingPrivacyData(profile.brand) : [];
  const brandMissing = profile ? [profile.theme.logoUrl ? null : "logotipo", profile.brand.description ? null : "descripción"].filter((v) => v !== null) : [];
  const unknown = "No se pudo consultar";
  const next = !activeBranch
    ? { href: "/cuenta", label: "Elegir sucursal", detail: "Selecciona dónde vas a trabajar antes de registrar movimientos." }
    : admin && missing.length > 0
      ? { href: "/negocio/programa", label: "Completar programa", detail: `Falta: ${missing.join(" y ")}.` }
      : { href: "/barra", label: "Escanear tarjeta", detail: "Registra la visita de un cliente o entrega su recompensa." };

  return <div className="space-y-7">
    {nuevo === "1" ? <p role="status" className="rounded-2xl border border-emerald-200 bg-emerald-50 px-5 py-4 text-sm font-semibold text-emerald-950">{membership.business_name} ya está creado y tu prueba empezó. Completa los pasos de «Preparación del programa» para recibir a tus clientes.</p> : null}
    {membership.role === "owner" || membership.role === "admin" ? <BackupDeviceInvite /> : null}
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
        <FlowCard number="02" icon="campaign" title="Confirmar los sellos" description="Revisa qué compras suman, elige cuántos sellos dar si tu programa permite más de uno y confirma." href="/barra" link="Registrar visita" />
        <FlowCard number="03" icon="activity" title="Revisar movimientos" description={seesLedger ? "Consulta cada sello, canje y corrección con la persona que lo registró." : "Gerencia y administración revisan los movimientos; tú puedes seguir con el siguiente cliente."} href={seesLedger ? "/movimientos" : "/barra"} link={seesLedger ? "Ver movimientos" : "Siguiente cliente"} />
      </ol>
    </section>

    {admin && <section aria-labelledby="preparacion-titulo" className="space-y-4"><div><p className="workspace-kicker">Administración</p><h2 id="preparacion-titulo" className="mt-1 text-2xl text-[#14233b]">Preparación del programa</h2>
      <p className="mt-1 text-sm text-slate-600">Lo indispensable para recibir clientes y sumar sellos. Los estados salen de los datos del servidor.</p></div>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <SetupCard title="Programa completo" href="/negocio/programa" detail={!programKnown ? unknown : missing.length ? `Falta: ${missing.join(" y ")}` : program?.reward_description ?? ""} ready={programKnown && missing.length === 0} icon="campaign" />
        <SetupCard title="Marca" href={brandMissing.includes("logotipo") ? "/negocio/programa" : "/negocio/marca"} detail={!profile ? unknown : brandMissing.length ? `Falta: ${brandMissing.join(" y ")}` : "Logotipo y descripción listos"} ready={Boolean(profile) && brandMissing.length === 0} icon="brand" />
        <SetupCard title="Datos de privacidad" href="/negocio/marca" detail={!profile ? unknown : privacyMissing.length ? `Falta: ${privacyMissing.join(", ")}` : "Responsable, domicilio y correo completos"} ready={Boolean(profile) && privacyMissing.length === 0} icon="account" />
        <SetupCard title="Registro de clientes" href="/negocio/marca" detail={!profile ? unknown : profile.enrollmentOpen ? "Abierto" : membership.role === "owner" ? "Cerrado: ábrelo cuando tu aviso esté revisado" : "Cerrado: lo abre el propietario"} ready={Boolean(profile?.enrollmentOpen)} icon="customers" />
        <SetupCard title="Equipo" href="/negocio/equipo" detail={summary ? `${summary.staff_active} persona${summary.staff_active === 1 ? "" : "s"} con acceso` : unknown} ready={Boolean(summary?.staff_active)} icon="team" />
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
