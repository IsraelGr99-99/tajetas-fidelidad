import { Fragment } from "react";
import Link from "next/link";
import { CardShowcase } from "./CardShowcase";
import { MarketingMotion } from "./MarketingMotion";
import { ProductScreen, type ScreenKind } from "./ProductScreen";
import styles from "./LoyaltyLanding.module.css";

type Locale = "es" | "en";

const CONTACT = "https://iautomexa.com/contacto/";

const sectionIds = ["sistema", "funciones", "aplicaciones", "wallet", "preguntas"] as const;

const content = {
  es: {
    nav: ["Sistema", "Funciones", "Tarjetas", "Wallet", "Preguntas"],
    cta: "Solicitar demo guiada",
    signup: "Registrar mi negocio",
    signupNote: "14 días de prueba, sin tarjeta de pago.",
    explore: "Ver cómo funciona",
    brandLine: "Una tecnología de",
    menu: "Menú",
    lang: "English",
    langLabel: "View in English",
    mainNav: "Navegación principal",
    mobileNav: "Navegación móvil",
    eyebrow: "Loyalty · Tarjetas de sellos digitales",
    headline: ["Haz", "que", "tus", "clientes"],
    headlineEm: ["quieran", "volver."],
    lead: "Una tarjeta de sellos digital con el nombre, el logotipo y los colores de tu negocio. Tus clientes la abren en su teléfono, tu personal suma visitas con un código QR y tú decides la recompensa. Para cualquier giro, con una o varias sucursales.",
    heroFigure: "Vista ilustrativa de la consola y de la tarjeta digital",
    heroCaption: "Vista ilustrativa · empresas y datos de ejemplo",
    chips: ["Código leído", "+1 sello en la tarjeta", "Recompensa lista"],
    passBusiness: "Brisa Helados",
    passLabel: "Tarjeta de sellos",
    passProgress: "5 de 8 sellos",
    passReward: "Un helado de regalo al juntar 8",
    modulesLabel: "Lo que incluye Loyalty",
    modules: ["Tarjeta de sellos", "Tu logotipo y colores", "Código QR de un solo uso", "Recompensas y canjes", "Límites por día", "Clientes", "Movimientos", "Multiempresa", "Sucursales", "Roles de usuario", "Google Wallet"],
    systemEyebrow: "Así funciona",
    systemTitle: <>Tu cliente ve una tarjeta.{" "}<em>Tú tienes el control del programa.</em></>,
    systemIntro: "Lo que necesitas para llevar un programa de lealtad ordenado: sumar sellos, entregar recompensas y saber qué pasó con cada una.",
    systemSteps: [
      { kind: "sello", title: "Suma un sello", text: "Tu cliente muestra su código QR, tu personal lo escanea, elige qué compró y confirma. El código cambia cada 2 minutos y solo sirve una vez." },
      { kind: "canje", title: "Entrega la recompensa", text: "Al completar la tarjeta, el cliente genera un código de canje. Se descuenta una sola vez, aunque se intente de nuevo." },
      { kind: "programa", title: "Define tu programa", text: "Cuántos sellos se necesitan, qué regalas, cuánto esperar entre sellos y cuántos se permiten al día. Cada cambio queda como una versión nueva." },
      { kind: "clientes", title: "Conoce a tus clientes", text: "Busca una tarjeta, revisa cuántos sellos y recompensas tiene y haz un ajuste con su motivo cuando haga falta." },
      { kind: "movimientos", title: "Revisa cada movimiento", text: "Sellos, canjes y reversos por sucursal, con quién los hizo y cuándo." },
      { kind: "equipo", title: "Organiza a tu equipo", text: "Invita a cada persona con su propio acceso, su rol y las sucursales donde trabaja." },
    ] as { kind: ScreenKind; title: string; text: string }[],
    systemNote: "Pantallas ilustrativas con personas y negocios ficticios.",
    featuresEyebrow: "Hecho para cualquier giro",
    featuresTitle: <>Tu marca, tus reglas.{" "}<em>Lealtad sin complicaciones.</em></>,
    multiTitle: "Multiempresa y multisucursal",
    multiText: "Administra varias empresas y sus sucursales desde una sola cuenta. La información de cada empresa queda separada.",
    multiOrg: "Tu cuenta",
    multiCompanies: [["Norte Barber Studio", ["Centro", "Cholula"]], ["Brisa Helados", ["Centro", "Cholula"]]] as [string, string[]][],
    rolesTitle: "Roles de usuario",
    rolesText: "Cada persona entra con su propio acceso y solo ve lo que su rol permite.",
    roles: ["Propietario", "Administración", "Gerencia", "Personal"],
    loyaltyTitle: "Fidelidad a tu medida",
    loyaltyText: "Tú defines cuántos sellos se necesitan y qué recompensa entregas.",
    loyaltyGoal: "8 sellos",
    loyaltyReward: "1 recompensa",
    brandTitle: "Con la imagen de tu negocio",
    brandText: "Tu nombre, logotipo, colores y textos en la tarjeta y en tu página, sin programar.",
    safeTitle: "Códigos que no se reutilizan",
    safeText: "Cada QR vence en 2 minutos y sirve una vez.",
    safeSteps: ["Escaneado", "Vencido"],
    accessTitle: "Entrada sin contraseña",
    accessText: "Tus clientes entran con un código que reciben en su correo.",
    fixTitle: "Correcciones con motivo",
    fixText: "Un error se revierte y queda registrado; nada se borra.",
    walletTileTitle: "En la cartera del teléfono",
    walletTileText: "Tus clientes guardan su tarjeta y la ven actualizada con cada sello.",
    walletTileLink: "Ver cómo funciona",
    flowEyebrow: "De la primera visita a la recompensa",
    flowTitle: <>Cuatro pasos,{" "}<em>un cliente que regresa.</em></>,
    flow: [
      { title: "Abre su tarjeta", text: "Con el enlace de tu negocio, desde el navegador de su teléfono." },
      { title: "Muestra su código", text: "Tu personal lo escanea al momento de la compra." },
      { title: "Suma un sello", text: "Su tarjeta avanza y puede ver cuánto le falta." },
      { title: "Canjea su recompensa", text: "Al completarla, recibe lo que tú definiste." },
    ],
    flowNote: "El sistema confirma códigos, límites y reglas antes de registrar cada sello o canje.",
    walletEyebrow: "En el teléfono de tu cliente",
    walletTitle: <>Sin apps que descargar.{" "}<em>Su tarjeta, siempre a la mano.</em></>,
    walletText: "Tus clientes abren el enlace de tu negocio, entran con un código y ya tienen su tarjeta. También pueden guardarla en la cartera de su teléfono, donde se actualiza con cada sello.",
    walletPoints: ["Registro desde el navegador, sin descargar nada", "Progreso y recompensa siempre visibles", "Para sumar sellos, muestran el QR de su tarjeta"],
    walletGoogle: "Google Wallet",
    walletGoogleStatus: "Disponible",
    walletApple: "Apple Wallet",
    walletAppleStatus: "Próximamente",
    walletNote: "Google Wallet requiere configurarse para cada negocio.",
    walletFigure: "Ilustración de una tarjeta guardada en la cartera del teléfono",
    trustEyebrow: "Hecho por iautomexa",
    trustTitle: <>Sencillo por fuera.{" "}<em>Sólido por dentro.</em></>,
    trust: [
      ["Reglas que se cumplen solas", "Sellos, recompensas y canjes los calcula el sistema, no el teléfono de cada quien."],
      ["Historial auditable", "Cada movimiento queda registrado; las correcciones se hacen con un ajuste y su motivo."],
      ["Empresas separadas", "Cada negocio ve únicamente su propia información."],
      ["Sin app para tus clientes", "Todo funciona desde el navegador del teléfono."],
    ],
    trustLink: "Conoce iautomexa",
    faqEyebrow: "Preguntas frecuentes",
    faqTitle: <>Todo claro{" "}<em>desde el inicio.</em></>,
    faqs: [
      ["¿Mis clientes tienen que descargar una app?", "No. Abren su tarjeta en el navegador y pueden guardarla en Google Wallet cuando el negocio lo tiene configurado. Apple Wallet llegará próximamente."],
      ["¿Funciona con varias sucursales o empresas?", "Sí. Puedes operar varias empresas y sucursales; cada negocio tiene su propio programa, su marca, su equipo y sus clientes."],
      ["¿Sirve para mi giro?", "Si tus clientes regresan, sirve: barberías, estéticas, heladerías, panaderías, tiendas, lavanderías, talleres o restaurantes. Tú escribes qué regalas y cuántos sellos se necesitan."],
      ["¿Funciona con puntos o niveles?", "Hoy Loyalty funciona con sellos: una compra que participa suma un sello. No ofrecemos puntos, niveles ni cupones."],
      ["¿Puedo limitar lo que hace mi equipo?", "Sí. Cada persona entra con su propio acceso y su rol define qué puede hacer; por ejemplo, el personal de mostrador registra sellos y canjes, y gerencia además puede revertir movimientos."],
      ["¿Cómo lo pruebo?", "Solicita una demo guiada: te mostramos Loyalty funcionando con negocios de ejemplo y datos ficticios, y resolvemos tus dudas."],
    ],
    finalEyebrow: "Tu siguiente visita empieza aquí",
    finalTitle: <>Hagamos que quieran{" "}<em>volver.</em></>,
    finalText: "Cuéntanos qué ofreces y cuántas sucursales tienes. Te mostramos Loyalty funcionando con datos de ejemplo.",
    footerTitle: "Cada visita puede ser el comienzo de algo más.",
    footer: "Tarjetas de sellos digitales para negocios que crecen con sus clientes.",
    footerExplore: "Explora",
    footerCompany: "Compañía",
  },
  en: {
    nav: ["System", "Features", "Cards", "Wallet", "FAQ"],
    cta: "Request a guided demo",
    signup: "Register my business",
    signupNote: "14-day trial, no payment card. Sign-up is in Spanish.",
    explore: "See how it works",
    brandLine: "Technology by",
    menu: "Menu",
    lang: "Español",
    langLabel: "Ver en español",
    mainNav: "Main navigation",
    mobileNav: "Mobile navigation",
    eyebrow: "Loyalty · Digital stamp cards",
    headline: ["Give", "your", "customers"],
    headlineEm: ["a", "reason", "to", "return."],
    lead: "A digital stamp card with your business name, logo, and colors. Customers open it on their phone, your staff adds visits with a QR code, and you decide the reward. For any kind of business, with one or many locations.",
    heroFigure: "Illustrative view of the console and the digital card",
    heroCaption: "Illustrative view · sample businesses and data",
    chips: ["Code scanned", "+1 stamp on the card", "Reward ready"],
    passBusiness: "Brisa Helados",
    passLabel: "Stamp card",
    passProgress: "5 of 8 stamps",
    passReward: "A free ice cream at 8 stamps",
    modulesLabel: "What Loyalty includes",
    modules: ["Stamp card", "Your logo and colors", "Single-use QR codes", "Rewards and redemptions", "Daily limits", "Customers", "Movements", "Multi-business", "Locations", "User roles", "Google Wallet"],
    systemEyebrow: "How it works",
    systemTitle: <>Your customer sees a card.{" "}<em>You stay in control of the program.</em></>,
    systemIntro: "What you need to run a tidy loyalty program: add stamps, hand out rewards, and know what happened with each one.",
    systemSteps: [
      { kind: "sello", title: "Add a stamp", text: "Your customer shows their QR code; your staff scans it, picks what was bought, and confirms. The code changes every 2 minutes and works only once." },
      { kind: "canje", title: "Hand out the reward", text: "When the card is complete, the customer creates a redemption code. It is deducted only once, even if someone tries again." },
      { kind: "programa", title: "Define your program", text: "How many stamps it takes, what you give, how long to wait between stamps, and how many are allowed per day. Every change becomes a new version." },
      { kind: "clientes", title: "Know your customers", text: "Find a card, check its stamps and rewards, and make an adjustment with a reason when needed." },
      { kind: "movimientos", title: "Review every movement", text: "Stamps, redemptions, and reversals by location, with who made them and when." },
      { kind: "equipo", title: "Organize your team", text: "Invite each person with their own access, role, and the locations where they work." },
    ] as { kind: ScreenKind; title: string; text: string }[],
    systemNote: "Illustrative screens with fictitious people and businesses.",
    featuresEyebrow: "Made for any kind of business",
    featuresTitle: <>Your brand, your rules.{" "}<em>Loyalty made simple.</em></>,
    multiTitle: "Multi-business, multi-location",
    multiText: "Manage several businesses and their locations from one account. Each business keeps its data separate.",
    multiOrg: "Your account",
    multiCompanies: [["Norte Barber Studio", ["Downtown", "Cholula"]], ["Brisa Helados", ["Downtown", "Cholula"]]] as [string, string[]][],
    rolesTitle: "User roles",
    rolesText: "Everyone signs in with their own access and only sees what their role allows.",
    roles: ["Owner", "Admin", "Manager", "Staff"],
    loyaltyTitle: "Loyalty your way",
    loyaltyText: "You decide how many stamps it takes and what reward you give.",
    loyaltyGoal: "8 stamps",
    loyaltyReward: "1 reward",
    brandTitle: "It looks like your business",
    brandText: "Your name, logo, colors, and copy on the card and on your page, no coding.",
    safeTitle: "Codes that cannot be reused",
    safeText: "Each QR expires in 2 minutes and works once.",
    safeSteps: ["Scanned", "Expired"],
    accessTitle: "Sign in without a password",
    accessText: "Customers enter with a code they receive by email.",
    fixTitle: "Corrections with a reason",
    fixText: "Mistakes are reversed and recorded; nothing is erased.",
    walletTileTitle: "In the phone wallet",
    walletTileText: "Customers save their card and see it update with every stamp.",
    walletTileLink: "See how it works",
    flowEyebrow: "From first visit to reward",
    flowTitle: <>Four steps,{" "}<em>one returning customer.</em></>,
    flow: [
      { title: "They open their card", text: "With your business link, in their phone's browser." },
      { title: "They show their code", text: "Your staff scans it at the time of purchase." },
      { title: "They earn a stamp", text: "Their card moves forward and shows what is left." },
      { title: "They redeem the reward", text: "Once complete, they receive what you defined." },
    ],
    flowNote: "The server confirms codes, limits, and rules before recording each stamp or redemption.",
    walletEyebrow: "On your customer's phone",
    walletTitle: <>No apps to download.{" "}<em>Their card, always at hand.</em></>,
    walletText: "Customers open your business link, enter a code, and have their card. They can also save it to their phone wallet, where it updates with every stamp.",
    walletPoints: ["Sign up in the browser, nothing to download", "Progress and reward always visible", "To earn stamps, they show their card's QR code"],
    walletGoogle: "Google Wallet",
    walletGoogleStatus: "Available",
    walletApple: "Apple Wallet",
    walletAppleStatus: "Coming soon",
    walletNote: "Google Wallet must be configured for each business.",
    walletFigure: "Illustration of a card saved in a phone wallet",
    trustEyebrow: "Built by iautomexa",
    trustTitle: <>Simple outside.{" "}<em>Solid inside.</em></>,
    trust: [
      ["Server-side rules", "Stamps, rewards, and redemptions are decided by the system, never the browser."],
      ["Auditable history", "Every movement is recorded; corrections are made with an adjustment and a reason."],
      ["Separate businesses", "Each business only sees its own information."],
      ["No app for customers", "Everything works from the phone's browser."],
    ],
    trustLink: "Discover iautomexa",
    faqEyebrow: "Frequently asked",
    faqTitle: <>Clear from{" "}<em>day one.</em></>,
    faqs: [
      ["Do my customers need to download an app?", "No. They open their card in the browser and can save it to Google Wallet when the business has it configured. Apple Wallet is coming soon."],
      ["Does it work with multiple locations or businesses?", "Yes. You can run several businesses and locations; each business has its own program, brand, team, and customers."],
      ["Does it fit my business?", "If your customers come back, it fits: barbershops, salons, ice cream shops, bakeries, stores, laundries, repair shops, or restaurants. You write what you give and how many stamps it takes."],
      ["Does it support points or tiers?", "Today Loyalty works with stamps: a participating purchase earns one stamp. We do not offer points, tiers, or coupons."],
      ["Can I limit what my team can do?", "Yes. Everyone signs in with their own access and their role defines what they can do; for example, counter staff record stamps and redemptions, and managers can also reverse movements."],
      ["How can I try it?", "Request a guided demo: we will show you Loyalty running with sample businesses and fictitious data, and answer your questions."],
    ],
    finalEyebrow: "Your next visit starts here",
    finalTitle: <>Bring them{" "}<em>back.</em></>,
    finalText: "Tell us what you offer and how many locations you have. We will show you Loyalty running with sample data.",
    footerTitle: "Every visit can be the start of something more.",
    footerExplore: "Explore",
    footerCompany: "Company",
    footer: "Digital stamp cards for businesses growing with their customers.",
  },
} as const;

function Arrow({ diagonal = false }: { diagonal?: boolean }) {
  return <span aria-hidden="true" className={styles.arrow}>{diagonal ? "↗" : "→"}</span>;
}

function Mark() {
  return <span className={styles.logoMark} aria-hidden="true">✳</span>;
}

function Icon({ name }: { name: "check" | "spark" | "qr" | "layers" | "shield" | "lock" | "phone" | "history" }) {
  const common = { fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  return <svg viewBox="0 0 24 24" aria-hidden="true" {...common}>
    {name === "check" && <path d="m5 12.5 4.5 4.5L19 7.5" />}
    {name === "spark" && <path d="m12 2 2.2 7.8L22 12l-7.8 2.2L12 22l-2.2-7.8L2 12l7.8-2.2L12 2Z" />}
    {name === "qr" && <><path d="M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h3v3h-3zM20 14v7h-6" /></>}
    {name === "layers" && <><path d="m12 3 9 5-9 5-9-5 9-5Z" /><path d="m3 13 9 5 9-5" /></>}
    {name === "shield" && <path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6l-8-3Z" />}
    {name === "lock" && <><rect x="4" y="10" width="16" height="11" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3" /></>}
    {name === "phone" && <><rect x="6" y="2" width="12" height="20" rx="3" /><path d="M11 18h2" /></>}
    {name === "history" && <><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5M12 7v5l3 2" /></>}
  </svg>;
}

function PassCard({ business, label, progress, reward, filled, goal, className = "" }: { business: string; label: string; progress: string; reward: string; filled: number; goal: number; className?: string }) {
  return <div className={`${styles.pass} ${className}`}>
    <div className={styles.passTop}><span className={styles.passMark} aria-hidden="true">✳</span><span>{business}</span></div>
    <span className={styles.passLabel}>{label}</span>
    <strong>{progress}</strong>
    <div className={styles.passStamps} aria-hidden="true">{Array.from({ length: goal }, (_, i) => <i key={i} data-stamp className={i < filled ? styles.stampOn : ""} />)}</div>
    <p>{reward}</p>
    <div className={styles.passQr} aria-hidden="true" />
  </div>;
}

export function LoyaltyLanding({ locale, signupOpen = false }: { locale: Locale; /** Solo con el registro abierto en la base (ADR-043). */ signupOpen?: boolean }) {
  const t = content[locale];
  const home = locale === "es" ? "/" : "/en";
  const otherLocale = locale === "es" ? "/en" : "/";
  const otherHrefLang = locale === "es" ? "en" : "es-MX";

  return <MarketingMotion className={styles.site}>
    <header data-header className={styles.header}>
      <div className={styles.wrap}>
        <Link href={home} className={styles.logo} aria-label="Loyalty by iautomexa"><Mark /><span>Loyalty<span className={styles.logoDot}>.</span></span></Link>
        <nav className={styles.desktopNav} aria-label={t.mainNav}>
          {t.nav.map((label, index) => <a data-section-link href={`#${sectionIds[index]}`} key={label}>{label}</a>)}
        </nav>
        <div className={styles.headerActions}>
          <Link className={styles.language} href={otherLocale} hrefLang={otherHrefLang} aria-label={t.langLabel}>{t.lang}</Link>
          <a className={`${styles.button} ${styles.buttonPrimary} ${styles.headerCta}`} href={CONTACT}>{t.cta} <Arrow diagonal /></a>
          <details data-mobile-menu className={styles.mobileMenu}>
            <summary>{t.menu} <span aria-hidden="true">☰</span></summary>
            <nav aria-label={t.mobileNav}>
              {t.nav.map((label, index) => <a data-section-link href={`#${sectionIds[index]}`} key={label}>{label}</a>)}
              <a href={CONTACT} className={styles.mobileCta}>{t.cta} <Arrow diagonal /></a>
            </nav>
          </details>
        </div>
      </div>
    </header>

    <main id="contenido">
      {/* Portada */}
      <section data-motion-hero className={styles.hero} aria-labelledby="hero-title">
        <div className={styles.aurora} aria-hidden="true"><i data-aurora /><i data-aurora /><i data-aurora /></div>
        <div className={`${styles.wrap} ${styles.heroInner}`}>
          <a data-hero-fade className={styles.brandPill} href="https://iautomexa.com/"><span className={styles.pillSpark} aria-hidden="true">✳</span>{t.brandLine} <strong>iautomexa</strong><Arrow diagonal /></a>
          <p data-hero-fade className={styles.eyebrow}>{t.eyebrow}</p>
          <h1 id="hero-title" className={styles.heroTitle}>
            <span className={styles.line}>{t.headline.map((word, i) => <Fragment key={i}><span className={styles.word}><span data-word>{word}</span></span>{" "}</Fragment>)}</span>
            <em className={styles.line}>{t.headlineEm.map((word, i) => <Fragment key={i}><span className={styles.word}><span data-word>{word}</span></span>{" "}</Fragment>)}</em>
          </h1>
          <p data-hero-fade className={styles.lead}>{t.lead}</p>
          <div data-hero-fade className={styles.heroActions}>
            {signupOpen ? <Link className={`${styles.button} ${styles.buttonPrimary} ${styles.buttonLarge}`} href="/registro">{t.signup} <Arrow /></Link> : null}
            <a className={`${styles.button} ${signupOpen ? styles.buttonGhost : styles.buttonPrimary} ${styles.buttonLarge}`} href={CONTACT}>{t.cta} <Arrow diagonal /></a>
            <a className={`${styles.button} ${styles.buttonGhost} ${styles.buttonLarge}`} href="#sistema">{t.explore} <Arrow /></a>
          </div>
          {signupOpen ? <p data-hero-fade className="mt-4 text-sm font-semibold text-slate-700">{t.signupNote}</p> : null}
        </div>
        <figure data-hero-stage className={styles.heroStage} aria-label={t.heroFigure}>
          <div data-hero-device className={styles.heroLaptop}>
            <ProductScreen kind="sello" locale={locale} />
          </div>
          <div data-hero-phone className={styles.heroPhone}>
            <div className={styles.phoneScreen}>
              <PassCard business={t.passBusiness} label={t.passLabel} progress={t.passProgress} reward={t.passReward} filled={5} goal={8} />
            </div>
          </div>
          <ul className={styles.chips} aria-hidden="true">
            {t.chips.map((chip, i) => <li key={chip} data-chip className={styles[`chip${i + 1}` as "chip1"]}><Icon name="check" />{chip}</li>)}
          </ul>
          <figcaption>{t.heroCaption}</figcaption>
        </figure>
        <div className={styles.marquee} aria-label={t.modulesLabel} role="region">
          <ul data-marquee className={styles.marqueeTrack}>
            {[...t.modules, ...t.modules].map((module, i) => <li key={i} aria-hidden={i >= t.modules.length || undefined}><Icon name="spark" />{module}</li>)}
          </ul>
        </div>
      </section>

      {/* Recorrido por el sistema */}
      <section id="sistema" data-tour className={styles.system} aria-labelledby="system-title">
        <div className={styles.wrap}>
          <header data-reveal className={styles.sectionHead}>
            <p className={styles.eyebrow}>{t.systemEyebrow}</p>
            <h2 id="system-title">{t.systemTitle}</h2>
            <p>{t.systemIntro}</p>
          </header>
          <div data-tour-stage className={styles.tour}>
            <ol className={styles.tourSteps}>
              {t.systemSteps.map((step, i) => <li key={step.kind} data-tour-step data-active={i === 0 ? "true" : undefined} className={styles.tourStep}>
                <span className={styles.tourIndex}>{String(i + 1).padStart(2, "0")}</span>
                <div className={styles.tourCopy}><h3>{step.title}</h3><p>{step.text}</p></div>
                <div data-tour-screen className={styles.tourScreen}><ProductScreen kind={step.kind} locale={locale} /></div>
              </li>)}
            </ol>
            <div className={styles.tourProgress} aria-hidden="true"><i data-tour-bar /></div>
          </div>
          <p className={styles.note}>{t.systemNote}</p>
        </div>
      </section>

      {/* Funciones */}
      <section id="funciones" className={styles.features} aria-labelledby="features-title">
        <div className={styles.wrap}>
          <header data-reveal className={styles.sectionHead}>
            <p className={styles.eyebrow}>{t.featuresEyebrow}</p>
            <h2 id="features-title">{t.featuresTitle}</h2>
          </header>
          <div className={styles.bento}>
            <article data-reveal className={`${styles.tile} ${styles.tileWide} ${styles.tileMulti}`}>
              <div className={styles.tileCopy}><span className={styles.tileIcon}><Icon name="layers" /></span><h3>{t.multiTitle}</h3><p>{t.multiText}</p></div>
              <div className={styles.orgTree} aria-hidden="true">
                <span className={styles.orgRoot}>✳ {t.multiOrg}</span>
                <div className={styles.orgCompanies}>
                  {t.multiCompanies.map(([company, branches]) => <div key={company} className={styles.orgCompany}>
                    <b>{company}</b>
                    {branches.map((branch) => <span key={branch}>{branch}</span>)}
                  </div>)}
                </div>
              </div>
            </article>
            <article data-reveal className={`${styles.tile} ${styles.tileTall} ${styles.tileLoyalty}`}>
              <div className={styles.tileCopy}><span className={styles.tileIcon}><Icon name="spark" /></span><h3>{t.loyaltyTitle}</h3><p>{t.loyaltyText}</p></div>
              <div className={styles.loyaltyVisual} aria-hidden="true">
                <div className={styles.stampGrid}>{Array.from({ length: 8 }, (_, i) => <i key={i} data-stamp className={i < 6 ? styles.stampOn : ""}>{i < 6 ? "✳" : ""}</i>)}</div>
                <div className={styles.ruleRow}><span>{t.loyaltyGoal}</span><span>→</span><span>{t.loyaltyReward}</span></div>
              </div>
            </article>
            <article data-reveal className={`${styles.tile} ${styles.tileRoles}`}>
              <div className={styles.tileCopy}><span className={styles.tileIcon}><Icon name="lock" /></span><h3>{t.rolesTitle}</h3><p>{t.rolesText}</p></div>
              <ul className={styles.roleChips} aria-label={t.rolesTitle}>{t.roles.map((role) => <li key={role}>{role}</li>)}</ul>
            </article>
            <article data-reveal className={`${styles.tile} ${styles.tileWide} ${styles.tileBrand}`}>
              <div className={styles.tileCopy}><span className={styles.tileIcon}><Icon name="spark" /></span><h3>{t.brandTitle}</h3><p>{t.brandText}</p></div>
              <div className={styles.miniPasses} aria-hidden="true"><i /><i /><i /></div>
            </article>
            <article data-reveal className={`${styles.tile} ${styles.tileSafe}`}>
              <div className={styles.tileCopy}><h3>{t.safeTitle}</h3><p>{t.safeText}</p></div>
              <div className={styles.safeVisual} aria-hidden="true"><Icon name="qr" /><span>{t.safeSteps[0]}</span><span className={styles.safeArrow}>→</span><span>{t.safeSteps[1]}</span></div>
            </article>
            <article data-reveal className={`${styles.tile} ${styles.tileAccess}`}>
              <div className={styles.tileCopy}><span className={styles.tileIcon}><Icon name="lock" /></span><h3>{t.accessTitle}</h3><p>{t.accessText}</p></div>
            </article>
            <article data-reveal className={`${styles.tile} ${styles.tileFix}`}>
              <div className={styles.tileCopy}><span className={styles.tileIcon}><Icon name="history" /></span><h3>{t.fixTitle}</h3><p>{t.fixText}</p></div>
            </article>
            <article data-reveal className={`${styles.tile} ${styles.tileWide} ${styles.tileWallet}`}>
              <div className={styles.tileCopy}><span className={styles.tileIcon}><Icon name="phone" /></span><h3>{t.walletTileTitle}</h3><p>{t.walletTileText}</p><a href="#wallet" className={styles.tileLink}>{t.walletTileLink} <Arrow /></a></div>
              <div className={styles.miniPasses} aria-hidden="true"><i /><i /><i /></div>
            </article>
          </div>
        </div>
      </section>

      {/* Flujo conectado */}
      <section data-flow className={styles.flow} aria-labelledby="flow-title">
        <div className={styles.wrap}>
          <header data-reveal className={`${styles.sectionHead} ${styles.centered}`}>
            <p className={styles.eyebrow}>{t.flowEyebrow}</p>
            <h2 id="flow-title">{t.flowTitle}</h2>
          </header>
          <div className={styles.flowTrack}>
            <svg className={styles.flowLine} viewBox="0 0 1000 40" preserveAspectRatio="none" aria-hidden="true">
              <path className={styles.flowLineBase} d="M20 20 H980" />
              <path data-flow-path className={styles.flowLineDraw} d="M20 20 H980" />
            </svg>
            <ol className={styles.flowNodes}>
              {t.flow.map((node, i) => <li key={node.title} data-flow-node>
                <span className={styles.flowDot}>{String(i + 1).padStart(2, "0")}</span>
                <h3>{node.title}</h3><p>{node.text}</p>
              </li>)}
            </ol>
          </div>
          <p className={`${styles.note} ${styles.centeredNote}`}>{t.flowNote}</p>
        </div>
      </section>

      <CardShowcase locale={locale} />

      {/* Wallet */}
      <section id="wallet" data-wallet className={styles.wallet} aria-labelledby="wallet-title">
        <div className={`${styles.wrap} ${styles.walletLayout}`}>
          <div data-reveal className={styles.walletCopy}>
            <p className={styles.eyebrow}>{t.walletEyebrow}</p>
            <h2 id="wallet-title">{t.walletTitle}</h2>
            <p className={styles.walletText}>{t.walletText}</p>
            <ul className={styles.walletPoints}>{t.walletPoints.map((point) => <li key={point}><Icon name="check" />{point}</li>)}</ul>
            <div className={styles.walletBadges}>
              <span className={styles.walletBadge}><b>{t.walletGoogle}</b><em className={styles.statusOn}>{t.walletGoogleStatus}</em></span>
              <span className={styles.walletBadge}><b>{t.walletApple}</b><em className={styles.statusSoon}>{t.walletAppleStatus}</em></span>
            </div>
            <p className={styles.note}>{t.walletNote}</p>
          </div>
          <figure className={styles.walletStage} aria-label={t.walletFigure}>
            <div className={styles.walletPhone}>
              <div className={styles.walletScreen}>
                <span className={styles.walletHeader}>Wallet</span>
                <div className={styles.walletStack} aria-hidden="true"><i /><i /></div>
                <div data-wallet-pass className={styles.walletPass}>
                  <PassCard business="Norte Barber Studio" label={t.passLabel} progress={locale === "es" ? "4 de 6 sellos" : "4 of 6 stamps"} reward={locale === "es" ? "Corte de cortesía al juntar 6" : "A complimentary cut at 6 stamps"} filled={4} goal={6} className={styles.passDark} />
                </div>
              </div>
            </div>
          </figure>
        </div>
      </section>

      {/* Confianza */}
      <section className={styles.trust} aria-labelledby="trust-title">
        <div className={`${styles.wrap} ${styles.trustLayout}`}>
          <header data-reveal className={styles.sectionHead}>
            <p className={styles.eyebrow}>{t.trustEyebrow}</p>
            <h2 id="trust-title">{t.trustTitle}</h2>
            <a href="https://iautomexa.com/" className={styles.tileLink}>{t.trustLink} <Arrow diagonal /></a>
          </header>
          <ul className={styles.trustGrid}>
            {t.trust.map(([title, text], i) => <li data-reveal key={title}><span className={styles.tileIcon}><Icon name={(["shield", "history", "lock", "phone"] as const)[i]} /></span><h3>{title}</h3><p>{text}</p></li>)}
          </ul>
        </div>
      </section>

      {/* Preguntas */}
      <section id="preguntas" className={styles.faq} aria-labelledby="faq-title">
        <div className={`${styles.wrap} ${styles.faqLayout}`}>
          <header data-reveal className={styles.sectionHead}>
            <p className={styles.eyebrow}>{t.faqEyebrow}</p>
            <h2 id="faq-title">{t.faqTitle}</h2>
          </header>
          <div className={styles.faqItems}>{t.faqs.map(([question, answer]) => <details key={question}><summary>{question}<span aria-hidden="true" /></summary><p>{answer}</p></details>)}</div>
        </div>
      </section>

      {/* Cierre */}
      <section className={styles.final} aria-labelledby="final-title">
        <div className={styles.aurora} aria-hidden="true"><i data-aurora /><i data-aurora /><i data-aurora /></div>
        <div data-reveal className={`${styles.wrap} ${styles.finalInner}`}>
          <p className={styles.eyebrow}>{t.finalEyebrow}</p>
          <h2 id="final-title">{t.finalTitle}</h2>
          <p>{t.finalText}</p>
          <div className={styles.finalActions}>
            {signupOpen ? <Link href="/registro" className={`${styles.button} ${styles.buttonLight} ${styles.buttonLarge}`}>{t.signup} <Arrow /></Link> : null}
            <a href={CONTACT} className={`${styles.button} ${signupOpen ? styles.buttonGhostDark : styles.buttonLight} ${styles.buttonLarge}`}>{t.cta} <Arrow diagonal /></a>
            <a href="#sistema" className={`${styles.button} ${styles.buttonGhostDark} ${styles.buttonLarge}`}>{t.explore} <Arrow /></a>
          </div>
        </div>
      </section>
    </main>

    <footer className={styles.footer}>
      <div className={styles.wrap}>
        <div className={styles.footerMain}>
          <div className={styles.footerBrand}><span className={styles.logo}><Mark /><span>Loyalty<span className={styles.logoDot}>.</span></span></span><p>{t.footerTitle}</p></div>
          <div className={styles.footerLinks}>
            <nav aria-label={t.footerExplore}><strong>{t.footerExplore}</strong>{t.nav.map((label, index) => <a href={`#${sectionIds[index]}`} key={label}>{label}</a>)}</nav>
            <nav aria-label={t.footerCompany}><strong>{t.footerCompany}</strong><a href="https://iautomexa.com/">iautomexa ↗</a><a href={CONTACT}>{t.cta} ↗</a></nav>
          </div>
        </div>
        <div className={styles.footerBottom}><span>© {new Date().getFullYear()} iautomexa · Loyalty</span><span>{t.footer}</span><Link href={otherLocale} hrefLang={otherHrefLang}>{t.lang} ↗</Link></div>
      </div>
    </footer>
  </MarketingMotion>;
}
