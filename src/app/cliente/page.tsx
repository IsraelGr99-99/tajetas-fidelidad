const steps = [
  { number: "01", title: "Identifica tu cuenta", body: "Conecta un correo o teléfono verificado cuando el acceso esté habilitado." },
  { number: "02", title: "Consulta tu progreso", body: "Tu tarjeta mostrará únicamente visitas confirmadas por Café Nómada." },
  { number: "03", title: "Canjea cuando corresponda", body: "La recompensa aparecerá como disponible después de una validación real." },
];

export default function ClientePage() {
  return (
    <main className="min-h-screen">
      <a href="#contenido" className="skip-link">Saltar al contenido</a>
      <header className="border-b border-[var(--ink)]/10 bg-[var(--cream)]">
        <nav className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-6 py-5 lg:px-10" aria-label="Navegación principal">
          <a href="/" className="flex items-center gap-3 text-sm font-bold tracking-[.18em] text-[var(--tobacco)]" aria-label="Café Nómada, inicio">
            <span className="grid h-10 w-10 place-items-center rounded-full bg-[var(--tobacco)] text-xl text-[var(--cream)]" aria-hidden="true">✦</span>
            <span>CAFÉ NÓMADA</span>
          </a>
          <div className="flex items-center gap-2 text-xs sm:gap-3 sm:text-sm">
            <span className="hidden text-[var(--tobacco)]/60 sm:inline">Portal cliente</span>
            <a href="/empleado" className="rounded-full border border-[var(--tobacco)]/20 px-3 py-2 font-bold text-[var(--tobacco)] transition hover:border-[var(--clay)] hover:text-[var(--clay)] sm:px-4">Consola empleado</a>
          </div>
        </nav>
      </header>

      <section id="contenido" className="mx-auto max-w-6xl px-6 pb-10 pt-12 lg:px-10 lg:pt-16" aria-labelledby="cliente-title">
        <div className="grid gap-8 lg:grid-cols-[1.05fr_.95fr] lg:items-end">
          <div>
            <p className="eyebrow">Portal cliente · Vista previa</p>
            <h1 id="cliente-title" className="mt-4 max-w-2xl text-5xl leading-[.98] text-[var(--tobacco)] sm:text-7xl">Tu ritual, guardado taza a taza.</h1>
            <p className="mt-6 max-w-xl text-lg leading-8 text-[var(--tobacco)]/70">Consulta tu tarjeta de Café Nómada y vuelve a lo que te hace bien. Esta vista es una demostración: todavía no hay una cuenta conectada.</p>
          </div>
          <div className="rounded-[1.75rem] border border-[var(--tobacco)]/12 bg-white/60 p-6 shadow-[0_18px_50px_rgba(61,44,36,.08)]" aria-labelledby="account-status-title" aria-describedby="account-status-description">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="eyebrow">Estado de acceso</p>
                <h2 id="account-status-title" className="mt-2 text-2xl text-[var(--tobacco)]">Cuenta no conectada</h2>
              </div>
              <span className="status status-demo">Demo</span>
            </div>
            <p id="account-status-description" className="mt-4 text-sm leading-6 text-[var(--tobacco)]/65">El inicio de sesión y la verificación de identidad todavía no están configurados.</p>
            <button type="button" disabled className="mt-6 w-full rounded-full bg-[var(--tobacco)]/15 px-5 py-3.5 text-sm font-bold text-[var(--tobacco)]/50" aria-describedby="login-disabled-note">Iniciar sesión próximamente</button>
            <p id="login-disabled-note" className="mt-3 text-center text-xs text-[var(--tobacco)]/55">Acción no disponible en esta demo.</p>
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-6 pb-16 lg:px-10" aria-labelledby="card-title">
        <div className="grain overflow-hidden rounded-[2rem] bg-[var(--tobacco)] p-6 text-[var(--cream)] sm:p-10">
          <div className="flex flex-col justify-between gap-6 sm:flex-row sm:items-start">
            <div>
              <p className="eyebrow text-[var(--mustard)]">Mi tarjeta</p>
              <h2 id="card-title" className="mt-3 text-3xl sm:text-4xl">Aún no hay visitas confirmadas</h2>
            </div>
            <span className="status border-[var(--cream)]/20 bg-[var(--cream)]/10 text-[var(--cream)]">Sin datos reales</span>
          </div>
          <div className="mt-10 grid gap-8 md:grid-cols-[1fr_auto] md:items-end">
            <div>
              <div className="flex items-baseline gap-3">
                <span className="text-7xl font-bold tracking-[-.06em] text-[var(--mustard)]" aria-hidden="true">—</span>
                <span className="text-xl text-[var(--cream)]/65">/ 9 visitas</span>
              </div>
              <div className="mt-5 h-3 overflow-hidden rounded-full bg-[var(--cream)]/15" aria-hidden="true">
                <div className="h-full w-0 rounded-full bg-[var(--mustard)]" />
              </div>
              <p className="mt-3 text-sm text-[var(--cream)]/60">Progreso no disponible: primero conecta tu cuenta y registra una visita válida.</p>
            </div>
            <div className="rounded-2xl border border-[var(--cream)]/15 bg-[var(--cream)]/5 p-5 md:w-64">
              <p className="text-xs font-bold uppercase tracking-[.18em] text-[var(--mustard)]">Recompensa</p>
              <p className="mt-3 text-lg text-[var(--cream)]/80">Todavía no disponible</p>
              <p className="mt-2 text-sm leading-6 text-[var(--cream)]/55">No se muestra una recompensa hasta tener una campaña activa configurada.</p>
            </div>
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-6 pb-20 lg:px-10" aria-labelledby="how-title">
        <div className="max-w-xl">
          <p className="eyebrow">Cuando esté listo</p>
          <h2 id="how-title" className="mt-4 text-4xl leading-tight text-[var(--tobacco)] sm:text-5xl">Una experiencia simple y comprobable.</h2>
        </div>
        <ol className="mt-10 grid gap-5 md:grid-cols-3">
          {steps.map((step) => (
            <li key={step.number} className="h-full list-none rounded-2xl border border-[var(--tobacco)]/10 bg-white/40 p-6">
              <span className="text-sm text-[var(--clay-strong)]">{step.number}</span>
              <h3 className="mt-8 text-2xl text-[var(--tobacco)]">{step.title}</h3>
              <p className="mt-3 leading-7 text-[var(--tobacco)]/65">{step.body}</p>
            </li>
          ))}
        </ol>
      </section>

      <footer className="border-t border-[var(--tobacco)]/10 px-6 py-8 text-sm text-[var(--tobacco)]/55 lg:px-10">
        <div className="mx-auto flex max-w-6xl flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <span>© 2026 Café Nómada · San Pedro Cholula</span>
          <a href="/" className="font-bold text-[var(--clay-strong)] underline-offset-4 hover:underline">Volver al inicio</a>
        </div>
      </footer>
    </main>
  );
}
