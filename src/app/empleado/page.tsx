"use client";

import { useState, type ReactNode } from "react";

const navItems = ["Resumen", "Registrar visita", "Clientes", "Configuración"] as const;
type ViewName = (typeof navItems)[number];

const viewDetails: Record<ViewName, { eyebrow: string; title: string; description: string }> = {
  Resumen: {
    eyebrow: "Resumen",
    title: "Hola, equipo de Café Nómada.",
    description: "Esta consola es una primera vista de producto. No está conectada a un negocio ni puede registrar operaciones todavía.",
  },
  "Registrar visita": {
    eyebrow: "Registrar visita",
    title: "Acredita una visita con respaldo.",
    description: "La operación requiere una cuenta de cliente, una compra, una sucursal y una campaña activa validadas por el servidor.",
  },
  Clientes: {
    eyebrow: "Clientes",
    title: "Consulta una tarjeta sin exponer datos de más.",
    description: "La búsqueda quedará disponible cuando el negocio y los permisos del equipo estén configurados.",
  },
  Configuración: {
    eyebrow: "Configuración",
    title: "Prepara el espacio de trabajo.",
    description: "Antes de operar, el negocio debe configurar su sucursal, campaña y permisos de equipo.",
  },
};

export default function EmpleadoPage() {
  const [activeView, setActiveView] = useState<ViewName>("Resumen");

  return (
    <main className="min-h-screen bg-[var(--cream)]">
      <div className="mx-auto flex min-h-screen max-w-[1440px] flex-col lg:flex-row">
        <aside className="border-b border-[var(--tobacco)]/10 bg-[var(--tobacco)] px-6 py-6 text-[var(--cream)] lg:w-72 lg:border-b-0 lg:border-r lg:px-7 lg:py-8" aria-label="Navegación de la consola">
          <a href="/" className="flex items-center gap-3 text-sm font-bold tracking-[.16em]" aria-label="Café Nómada, inicio">
            <span className="grid h-10 w-10 place-items-center rounded-full bg-[var(--mustard)] text-xl text-[var(--tobacco)]" aria-hidden="true">✦</span>
            <span>CAFÉ NÓMADA</span>
          </a>
          <div className="mt-10">
            <p className="eyebrow text-[var(--mustard)]">Consola empleado</p>
            <p className="mt-2 text-sm leading-6 text-[var(--cream)]/60">Herramientas para cuidar cada visita.</p>
          </div>
          <nav className="mt-8 grid gap-2 sm:grid-cols-4 lg:grid-cols-1" aria-label="Secciones de la demo">
            {navItems.map((item) => {
              const isActive = item === activeView;
              return (
                <button key={item} type="button" onClick={() => setActiveView(item)} aria-current={isActive ? "page" : undefined} aria-pressed={isActive} className={`rounded-xl px-4 py-3 text-left text-sm font-bold transition ${isActive ? "bg-[var(--cream)] text-[var(--tobacco)]" : "text-[var(--cream)]/65 hover:bg-white/10 hover:text-[var(--cream)]"}`}>
                  {item}
                </button>
              );
            })}
          </nav>
          <div className="mt-8 rounded-2xl border border-[var(--cream)]/15 bg-[var(--cream)]/5 p-4">
            <span className="status border-[var(--mustard)]/30 bg-[var(--mustard)]/10 text-[var(--mustard)]">Demo sin conexión</span>
            <p className="mt-3 text-xs leading-5 text-[var(--cream)]/55">Las acciones están bloqueadas hasta configurar el negocio y el acceso del equipo.</p>
          </div>
        </aside>

        <section className="flex-1 px-6 py-8 lg:px-10 lg:py-10" aria-labelledby="employee-title">
          <header className="flex flex-col gap-5 border-b border-[var(--tobacco)]/10 pb-7 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="eyebrow">{viewDetails[activeView].eyebrow}</p>
              <h1 id="employee-title" className="mt-3 text-4xl text-[var(--tobacco)] sm:text-5xl">{viewDetails[activeView].title}</h1>
              <p className="mt-3 max-w-2xl leading-7 text-[var(--tobacco)]/65">{viewDetails[activeView].description}</p>
            </div>
            <span className="status status-demo self-start sm:self-auto">Estado: demo</span>
          </header>

          {activeView === "Resumen" && (
            <>
              <div className="mt-8 grid gap-5 sm:grid-cols-3" aria-label="Estado de la configuración">
                <StatusCard label="Negocio" value="No configurado" detail="Falta una cuenta de negocio activa." />
                <StatusCard label="Sucursal" value="No seleccionada" detail="Elige una sucursal cuando exista." />
                <StatusCard label="Campaña" value="No activa" detail="No hay reglas de visitas disponibles." />
              </div>
              <div className="mt-8 grid gap-5 xl:grid-cols-[1.25fr_.75fr]">
                <VisitActionCard />
                <ActivityCard />
              </div>
            </>
          )}

          {activeView === "Registrar visita" && (
            <div className="mt-8 grid gap-5 xl:grid-cols-[1.1fr_.9fr]">
              <VisitActionCard />
              <RedemptionCard />
            </div>
          )}

          {activeView === "Clientes" && (
            <EmptyPanel
              className="mt-8"
              title="No hay clientes cargados"
              description="La búsqueda y lectura de una tarjeta estarán disponibles después de configurar el negocio, los permisos y el acceso seguro. Esta demo no contiene PII de clientes."
            >
              <label htmlFor="client-search" className="mt-7 block max-w-xl text-sm font-bold text-[var(--tobacco)]">
                Buscar tarjeta
                <input id="client-search" disabled placeholder="Disponible con backend" className="mt-2 w-full rounded-xl border border-[var(--tobacco)]/15 bg-[var(--tobacco)]/5 px-4 py-3 text-sm text-[var(--tobacco)] placeholder:text-[var(--tobacco)]/40" />
              </label>
              <p className="mt-3 text-xs text-[var(--tobacco)]/55" role="status">No se ejecutó ninguna búsqueda.</p>
            </EmptyPanel>
          )}

          {activeView === "Configuración" && (
            <div className="mt-8 grid gap-5 sm:grid-cols-2">
              <StatusCard label="Negocio" value="No configurado" detail="Falta una cuenta de negocio activa." />
              <StatusCard label="Permisos" value="No verificados" detail="El acceso del equipo todavía no está conectado." />
              <StatusCard label="Sucursal" value="No seleccionada" detail="Elige una sucursal cuando exista." />
              <StatusCard label="Conexión" value="Backend pendiente" detail="No se ha intentado ninguna operación." />
            </div>
          )}

          <p className="mt-8 text-xs text-[var(--tobacco)]/55" role="status">Vista activa: {activeView}. Los cambios de navegación son locales a esta demo y no se persisten.</p>
        </section>
      </div>
    </main>
  );
}

function VisitActionCard() {
  return (
    <section className="rounded-3xl border border-[var(--tobacco)]/10 bg-white/70 p-6 sm:p-8" aria-labelledby="quick-action-title">
      <div className="flex flex-col justify-between gap-5 sm:flex-row sm:items-start">
        <div>
          <p className="eyebrow">Operación principal</p>
          <h2 id="quick-action-title" className="mt-3 text-3xl text-[var(--tobacco)]">Acreditar una visita</h2>
        </div>
        <span className="status status-blocked">Bloqueado</span>
      </div>
      <p className="mt-4 max-w-xl leading-7 text-[var(--tobacco)]/65">El registro debe validar una cuenta de cliente, una compra, una sucursal y una campaña activa en el servidor. La acción no se simula en esta vista.</p>
      <div className="mt-7 grid gap-4 sm:grid-cols-2">
        <label htmlFor="client-reference" className="text-sm font-bold text-[var(--tobacco)]">
          Cliente
          <input id="client-reference" disabled placeholder="Buscar por correo o teléfono" className="mt-2 w-full rounded-xl border border-[var(--tobacco)]/15 bg-[var(--tobacco)]/5 px-4 py-3 text-sm text-[var(--tobacco)] placeholder:text-[var(--tobacco)]/40" aria-describedby="action-note" />
        </label>
        <label htmlFor="purchase-reference" className="text-sm font-bold text-[var(--tobacco)]">
          Referencia de compra
          <input id="purchase-reference" disabled placeholder="Disponible con backend" className="mt-2 w-full rounded-xl border border-[var(--tobacco)]/15 bg-[var(--tobacco)]/5 px-4 py-3 text-sm text-[var(--tobacco)] placeholder:text-[var(--tobacco)]/40" aria-describedby="action-note" />
        </label>
      </div>
      <button type="button" disabled className="mt-6 rounded-full bg-[var(--tobacco)]/15 px-6 py-3.5 text-sm font-bold text-[var(--tobacco)]/50" aria-describedby="action-note">Validar compra y acreditar</button>
      <p id="action-note" className="mt-3 text-xs text-[var(--tobacco)]/55">Sin cambios guardados. La confirmación aparecerá antes de una operación real, cuando autenticación, reglas y RPC estén conectados.</p>
    </section>
  );
}

function ActivityCard() {
  return (
    <section className="rounded-3xl bg-[var(--mustard)] p-6 sm:p-8" aria-labelledby="activity-title">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="eyebrow text-[var(--tobacco)]/70">Actividad</p>
          <h2 id="activity-title" className="mt-3 text-3xl text-[var(--tobacco)]">Sin eventos todavía</h2>
        </div>
        <span className="text-3xl" aria-hidden="true">○</span>
      </div>
      <p className="mt-5 leading-7 text-[var(--tobacco)]/70">Aquí aparecerán eventos aceptados del ledger cuando el sistema esté conectado. No hay datos de clientes en esta demo.</p>
      <div className="mt-8 border-t border-[var(--tobacco)]/15 pt-5 text-sm text-[var(--tobacco)]/60">
        <p className="font-bold text-[var(--tobacco)]">Último evento</p>
        <p className="mt-1">No disponible</p>
      </div>
    </section>
  );
}

function RedemptionCard() {
  return (
    <section className="rounded-3xl border border-[var(--tobacco)]/10 bg-[var(--cream)] p-6 sm:p-8" aria-labelledby="redemption-title">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="eyebrow">Segunda operación</p>
          <h2 id="redemption-title" className="mt-3 text-3xl text-[var(--tobacco)]">Canjear recompensa</h2>
        </div>
        <span className="status status-blocked">Bloqueado</span>
      </div>
      <p className="mt-5 leading-7 text-[var(--tobacco)]/65">El canje solo debe aparecer después de comprobar en el servidor que la recompensa está disponible. No se muestran saldos ni clientes inventados.</p>
      <button type="button" disabled className="mt-7 rounded-full bg-[var(--tobacco)]/15 px-6 py-3.5 text-sm font-bold text-[var(--tobacco)]/50" aria-describedby="redemption-note">Confirmar canje</button>
      <p id="redemption-note" className="mt-3 text-xs leading-5 text-[var(--tobacco)]/55">No se puede confirmar mientras el backend y los permisos no estén configurados.</p>
    </section>
  );
}

function EmptyPanel({ title, description, className = "", children }: { title: string; description: string; className?: string; children?: ReactNode }) {
  return (
    <section className={`${className} rounded-3xl border border-dashed border-[var(--tobacco)]/20 bg-white/50 p-6 sm:p-8`} aria-labelledby="empty-panel-title">
      <span className="status status-demo">Sin datos</span>
      <h2 id="empty-panel-title" className="mt-5 text-3xl text-[var(--tobacco)]">{title}</h2>
      <p className="mt-4 max-w-2xl leading-7 text-[var(--tobacco)]/65">{description}</p>
      {children}
    </section>
  );
}

function StatusCard({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <article className="rounded-2xl border border-[var(--tobacco)]/10 bg-white/60 p-5">
      <p className="text-xs font-bold uppercase tracking-[.16em] text-[var(--clay-strong)]">{label}</p>
      <p className="mt-4 text-xl font-bold text-[var(--tobacco)]">{value}</p>
      <p className="mt-2 text-sm leading-6 text-[var(--tobacco)]/60">{detail}</p>
    </article>
  );
}
