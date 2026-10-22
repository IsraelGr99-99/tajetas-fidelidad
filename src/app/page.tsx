const benefits = [
  ["01", "Acumula", "Cada compra elegible suma una visita a tu tarjeta."],
  ["02", "Completa", "Llega a 9 visitas y desbloquea una bebida estándar."],
  ["03", "Disfruta", "Canjea tu recompensa en Café Nómada, sin letras pequeñas."],
];

export default function Home() {
  return (
    <main id="inicio" className="min-h-screen overflow-hidden">
      <a href="#contenido" className="skip-link">Saltar al contenido</a>
      <header>
        <nav
          className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-6 py-5 lg:px-10 lg:py-6"
          aria-label="Navegación principal"
        >
          <a
            href="#inicio"
            className="flex items-center gap-3 text-sm font-bold tracking-[.18em] text-[var(--tobacco)]"
            aria-label="Café Nómada, inicio"
          >
            <span
              className="grid h-10 w-10 place-items-center rounded-full bg-[var(--tobacco)] text-xl text-[var(--cream)]"
              aria-hidden="true"
            >
              ✦
            </span>
            CAFÉ NÓMADA
          </a>
          <div className="flex w-full flex-wrap items-center justify-end gap-2 text-xs text-[var(--tobacco)]/75 sm:w-auto sm:gap-3 sm:text-sm">
            <a href="#como-funciona" className="rounded-full px-3 py-2 transition hover:text-[var(--clay)]">
              Cómo funciona
            </a>
            <a
              href="/cliente"
              className="rounded-full border border-[var(--tobacco)]/20 px-3 py-2 font-bold transition hover:border-[var(--clay)] hover:text-[var(--clay)] sm:px-4"
            >
              Portal cliente
            </a>
            <a
              href="/empleado"
              className="rounded-full bg-[var(--tobacco)] px-3 py-2 font-bold text-[var(--cream)] transition hover:bg-[var(--clay)] sm:px-4"
            >
              Consola empleado
            </a>
            <a
              href="https://iautomexa.com"
              className="rounded-full bg-[var(--tobacco)] px-3 py-2 font-bold text-[var(--cream)] transition hover:bg-[var(--clay)] sm:px-4"
            >
              iautomexa
            </a>
          </div>
        </nav>
      </header>

      <section
        className="grain relative mx-4 overflow-hidden rounded-[2rem] bg-[var(--tobacco)] px-6 py-14 text-[var(--cream)] sm:mx-6 sm:px-12 sm:py-16 lg:mx-10 lg:px-20 lg:py-24"
        id="contenido"
        aria-labelledby="hero-title"
      >
        <div className="relative z-10 grid gap-12 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-end">
          <div className="max-w-3xl">
            <p className="eyebrow text-[var(--mustard)]">San Pedro Cholula · Puebla</p>
            <h1 id="hero-title" className="mt-6 max-w-2xl text-5xl leading-[.98] sm:text-7xl">
              Historias que se cuentan taza a taza.
            </h1>
            <p className="mt-8 max-w-xl text-lg leading-8 text-[var(--cream)]/75">
              Tu próxima historia empieza con un buen café. Guarda tus visitas, descubre tu progreso y vuelve por esa bebida que ya te ganaste.
            </p>
            <div className="mt-10 flex flex-col gap-3 sm:flex-row">
              <a
                href="/cliente"
                className="rounded-full bg-[var(--mustard)] px-7 py-4 text-center font-bold text-[var(--tobacco)] transition hover:bg-[var(--cream)]"
              >
                Ver mi tarjeta
              </a>
              <a
                href="#como-funciona"
                className="rounded-full border border-[var(--cream)]/30 px-7 py-4 text-center font-bold transition hover:border-[var(--mustard)] hover:text-[var(--mustard)]"
              >
                Ver cómo funciona
              </a>
            </div>
          </div>

          <div className="w-full max-w-[250px] rotate-2 rounded-2xl bg-[var(--cream)] p-5 text-[var(--tobacco)] shadow-2xl lg:justify-self-end">
            <p className="text-xs font-bold uppercase tracking-[.2em] text-[var(--clay-strong)]">Tu tarjeta</p>
            <div className="mt-5 grid grid-cols-5 gap-2" aria-hidden="true">
              {Array.from({ length: 9 }, (_, index) => (
                <span
                  key={index}
                  className={`grid h-8 w-8 place-items-center rounded-full border border-[var(--mustard)] text-xs ${index < 4 ? "bg-[var(--mustard)]" : ""}`}
                >
                  {index < 4 ? "✦" : index + 1}
                </span>
              ))}
              <span className="grid h-8 w-8 place-items-center rounded-full bg-[var(--mustard)] text-xs" aria-hidden="true">
                ★
              </span>
            </div>
            <p className="mt-4 text-xs text-[var(--tobacco)]/60">Ejemplo visual · no es una cuenta real</p>
          </div>
        </div>
        <div className="absolute -right-20 -top-20 h-72 w-72 rounded-full border border-[var(--mustard)]/30 sm:h-96 sm:w-96" aria-hidden="true" />
      </section>

      <section id="como-funciona" className="mx-auto max-w-6xl px-6 py-20 lg:px-10" aria-labelledby="how-title">
        <div className="max-w-xl">
          <p className="eyebrow">El ritual continúa</p>
          <h2 id="how-title" className="mt-4 text-4xl leading-tight text-[var(--tobacco)] sm:text-5xl">
            Una tarjeta para volver a lo que te hace bien.
          </h2>
        </div>
        <div className="mt-12 grid gap-5 md:grid-cols-3">
          {benefits.map(([number, title, body]) => (
            <article key={number} className="h-full rounded-2xl border border-[var(--tobacco)]/10 bg-white/40 p-7">
              <span className="text-sm text-[var(--clay-strong)]">{number}</span>
              <h3 className="mt-10 text-2xl text-[var(--tobacco)]">{title}</h3>
              <p className="mt-3 leading-7 text-[var(--tobacco)]/65">{body}</p>
            </article>
          ))}
        </div>
      </section>

      <section
        id="registro"
        className="mx-6 mb-10 rounded-[2rem] bg-[var(--mustard)] px-6 py-14 text-center text-[var(--tobacco)] lg:mx-10 lg:px-10"
        aria-labelledby="registration-title"
      >
        <p className="stamp mx-auto inline-block rounded-full px-4 py-2 text-xs font-bold">PRÓXIMAMENTE EN LÍNEA</p>
        <h2 id="registration-title" className="mx-auto mt-6 max-w-2xl text-4xl leading-tight sm:text-5xl">
          Tu mesa de siempre, ahora también en tu bolsillo.
        </h2>
        <p className="mx-auto mt-5 max-w-lg leading-7 text-[var(--tobacco)]/75">
          El registro digital estará disponible muy pronto. Mientras tanto, explora la vista de cliente para conocer la experiencia propuesta.
        </p>
        <div className="mt-8 flex flex-col justify-center gap-3 sm:flex-row">
          <a href="/cliente" className="inline-block rounded-full bg-[var(--tobacco)] px-7 py-4 font-bold text-[var(--cream)] transition hover:bg-[var(--clay)]">
            Abrir portal cliente
          </a>
          <a href="/empleado" className="inline-block rounded-full border border-[var(--tobacco)]/30 px-7 py-4 font-bold transition hover:border-[var(--tobacco)]">
            Ver consola empleado
          </a>
        </div>
      </section>

      <footer className="mx-auto flex max-w-6xl flex-col gap-3 px-6 pb-8 text-xs text-[var(--tobacco)]/55 sm:flex-row sm:items-center sm:justify-between lg:px-10">
        <span>© 2026 Café Nómada</span>
        <span>
          Una experiencia de <a className="underline underline-offset-4 hover:text-[var(--clay)]" href="https://iautomexa.com">iautomexa</a>
        </span>
      </footer>
    </main>
  );
}
