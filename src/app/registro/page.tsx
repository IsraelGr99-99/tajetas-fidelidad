import type { Metadata } from "next";
import Link from "next/link";
import { MfaGate } from "@/components/staff/MfaGate";
import { SignOutButton } from "@/components/staff/SignOutButton";
import { SIGNUP_PATH } from "@/domain/business/onboarding";
import { CONSOLE_HOME, LOGIN_PATH } from "@/domain/staff/routes";
import { TRIAL_DAYS } from "@/domain/subscription/subscription";
import { serverEnv } from "@/lib/env";
import { getSignupStatus, getSignupStep } from "@/lib/signup";
import styles from "../entrar/entrar.module.css";
import { SignupBusinessForm } from "./SignupBusinessForm";
import { SignupEmail } from "./SignupEmail";
import { SignupSteps } from "./SignupSteps";

export const metadata: Metadata = { title: "Registrar mi negocio | iautomexa Loyalty", robots: { index: false } };

/** Registro autoservicio (ADR-043). El servidor decide el paso; la base vuelve a comprobarlo todo al crear. */
export default async function SignupPage() {
  const status = await getSignupStatus();

  return <div className={`${styles.page} console-shell`}>
    <div className={styles.aurora} aria-hidden="true"><i /><i /><i /></div>
    <header className={styles.header}>
      <Link href="/" aria-label="iautomexa Loyalty, ir al inicio" className={styles.logo}><span aria-hidden="true">✳</span><strong>Loyalty<i>.</i></strong></Link>
      <Link href={LOGIN_PATH} className={styles.helpLink}>Ya tengo cuenta</Link>
    </header>

    <main id="contenido" className="relative z-[1] mx-auto w-full max-w-[42rem] flex-1 px-4 py-8 sm:py-12">
      <div className={styles.card}>
        <p className={styles.eyebrow}>Registro de negocios</p>
        {status === "open" ? <OpenSignup /> : (
          <>
            <h1>{status === "closed" ? "El registro todavía no está abierto" : "El registro no está disponible"}</h1>
            <div role="status" className={`${styles.formFrame} ${styles.unavailable}`}>
              {status === "closed" ? <>Estamos terminando los textos legales del servicio. Cuando estén listos podrás crear aquí la tarjeta de sellos de tu negocio.</>
                : status === "not_configured" ? <><strong>Integración no configurada.</strong> Este entorno todavía no tiene conexión con Supabase.</>
                  : <>No pudimos comprobar si está abierto. Actualiza la página en un momento.</>}
            </div>
            <p className={styles.help}>¿Ya eres parte de un negocio? <Link href={LOGIN_PATH}>Entra a tu consola</Link>. Tu cuenta no cambia.</p>
          </>
        )}
      </div>
    </main>

    <footer className={styles.footer}>
      <span>© {new Date().getFullYear()} iautomexa · Loyalty</span>
      <nav aria-label="Enlaces del pie">
        <Link href="/terminos">Términos</Link>
        <Link href="/privacidad">Privacidad</Link>
        <Link href="/" className={styles.footerHome}>Conocer Loyalty →</Link>
      </nav>
    </footer>
  </div>;
}

async function OpenSignup() {
  const current = await getSignupStep();

  if (current.step === "trial_used") return <>
    <h1>Ya usaste tu prueba</h1>
    <p className={styles.intro}>{current.businessName ? <>Tu cuenta es dueña de <strong className="break-words">{current.businessName}</strong>. </> : "Con esta cuenta o este buzón ya se registró un negocio. "}Cada persona puede registrar un solo negocio con prueba.</p>
    {current.businessName ? null : <p className={styles.help}>Si necesitas otro negocio, escríbenos: podemos darlo de alta nosotros.</p>}
    <div className="mt-6 flex flex-col gap-3 sm:flex-row">{current.businessName ? <Link href={CONSOLE_HOME} className="workspace-action">Ir a mi consola</Link> : null}
      <SignOutButton className="workspace-action-secondary" /></div>
  </>;

  if (current.step === "email") return <>
    <h1>Crea la tarjeta de tu negocio</h1>
    <p className={styles.intro}>{TRIAL_DAYS} días de prueba, sin pedirte una tarjeta de pago. Empieza por tu correo: será tu acceso como persona dueña.</p>
    <div className={styles.formFrame}><SignupSteps current={1} /><SignupEmail /></div>
  </>;

  if (current.step === "second_factor") return <>
    <h1>Protege tu cuenta</h1>
    <p className={styles.intro}>Vas a manejar datos de tus clientes, así que tu cuenta necesita un segundo paso: un código de una app de autenticación en tu teléfono.</p>
    <div className={styles.formFrame}><SignupSteps current={2} />
      <div className="mt-5"><MfaGate enrolled={current.enrolled} next={SIGNUP_PATH} /></div></div>
    <div className="mt-4"><SignOutButton className="workspace-action-secondary" /></div>
  </>;

  return <>
    <h1>Cuéntanos de tu negocio</h1>
    <p className={styles.intro}>Entraste como <strong className="break-all text-slate-900">{current.email}</strong>. Casi todo se puede cambiar después en tu consola.</p>
    {current.invited ? <p role="note" className="mt-4 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm leading-6 text-amber-950">Tienes una invitación pendiente de otro negocio. Si venías a eso, <Link href={CONSOLE_HOME} className="font-bold underline underline-offset-4">acéptala en tu consola</Link> en vez de registrar uno nuevo.</p> : null}
    {current.otherBusinesses.length ? <p role="note" className="mt-4 break-words rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm leading-6 text-slate-700">Ya formas parte de {current.otherBusinesses.join(", ")}. Tu acceso ahí no cambia: el negocio nuevo es aparte.</p> : null}
    <div className={styles.formFrame}><SignupSteps current={3} />
      <SignupBusinessForm publicPrefix={new URL("/c/", serverEnv().NEXT_PUBLIC_APP_URL).toString()} /></div>
  </>;
}
