import type { CSSProperties } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { SampleCard } from "@/components/customer/SampleCard";
import { BrandMark } from "@/components/loyalty/BrandMark";
import { customerPaths } from "@/domain/customer/business-route";
import { PHONE_AUTH_ENABLED } from "@/lib/business";
import { getCustomerBusiness } from "@/lib/customer/business";
import { getCustomerSession } from "@/lib/customer/session";
import { customerSignOutAction } from "../actions";
import { AccessFlow } from "./AccessFlow";
import { ProfileForm } from "./ProfileForm";
import { ReactivateAccount } from "./ReactivateAccount";
import styles from "./page.module.css";

export async function CustomerAccessView({ businessSlug, searchParams }: { businessSlug: string; searchParams: Promise<{ salida?: string; eliminada?: string; desactivada?: string }> }) {
  const { salida, eliminada, desactivada } = await searchParams;
  const [session, { theme, enrollmentOpen, program, rule }] = await Promise.all([getCustomerSession(businessSlug), getCustomerBusiness(businessSlug)]);
  const paths = customerPaths(businessSlug);
  if (session.status === "enrolled") redirect(paths.card);

  const completing = session.status === "not_enrolled";
  const disabled = session.status === "disabled";
  // Sin altas nuevas, pero quien ya tiene tarjeta siempre puede entrar a verla.
  const noSignups = program !== "open" && !disabled;

  const title = disabled ? "Tu tarjeta está desactivada" : noSignups ? (completing ? "Todavía no tienes tarjeta aquí" : "Entra a tu tarjeta") : completing ? "Completa tu tarjeta" : "Entra o crea tu tarjeta";
  const description = disabled
    ? "Puedes volver a activarla. Tus sellos y recompensas siguen guardados."
    : noSignups
      ? completing ? "Por ahora este programa no acepta tarjetas nuevas." : "Por ahora no hay tarjetas nuevas. Si ya tienes la tuya, entra con el código que te enviaremos."
    : completing
      ? "Ya verificamos tu contacto. Confirma tus preferencias para terminar."
      : "El mismo acceso sirve para crear tu tarjeta o volver a entrar. Solo necesitas un código; no hay contraseñas.";

  return (
    <main id="contenido" className={styles.access} style={{ "--marca-fondo": theme.background, "--marca-texto": theme.text } as CSSProperties}>
      <header className={styles.header}>
        <div className={styles.headerInner}>
          <Link href={paths.home} className={styles.brand} aria-label={`${theme.businessName}, ir al inicio`}><BrandMark theme={theme} className="h-[42px] w-[42px] rounded-[14px] text-[1.35rem]" /><span><strong>{theme.businessName}</strong><small>Tarjeta de fidelidad</small></span></Link>
          <Link href={paths.home} className={styles.back}>← <span>Conocer el programa</span></Link>
        </div>
      </header>

      <div className={styles.layout}>
        <aside className={styles.story} aria-labelledby="story-title">
          <div className={styles.storyInner}>
            <p className={styles.storyKicker}><span aria-hidden="true">✳</span> {theme.businessName.toLocaleUpperCase("es-MX")} · TARJETA DIGITAL</p>
            <h2 id="story-title">Tu próxima recompensa empieza aquí.</h2>
            <p className={styles.storyCopy}>Una tarjeta para tus visitas, tus sellos y tus recompensas. Siempre a la mano, sin instalar otra aplicación.</p>
            <ol className={styles.steps} aria-label="Cómo funciona la tarjeta">
              <li><span>01</span> Entra con un código seguro</li>
              <li><span>02</span> Presenta tu tarjeta al comprar</li>
              <li><span>03</span> Revisa tu avance cuando quieras</li>
            </ol>
            {rule && <>
              <div className={styles.storyCard}>
                <SampleCard theme={theme} rule={rule} />
              </div>
              <p className={styles.storyNote}>Vista de ejemplo. Tus sellos reales aparecen después de entrar.</p>
            </>}
          </div>
        </aside>

        <section className={styles.formArea} aria-labelledby="access-title">
          <div className={styles.formCard}>
            <div className={styles.formTop}>
              <span className={styles.formIcon} aria-hidden="true">✦</span>
              <p>{disabled ? "REACTIVAR TARJETA" : completing && !noSignups ? "UN ÚLTIMO PASO" : "ACCESO CON CÓDIGO"}</p>
            </div>
            <h1 id="access-title">{title}</h1>
            <p className={styles.description}>{description}</p>

            {eliminada ? <p role="status" className={styles.success}>Eliminamos tus datos personales de {theme.businessName}.</p> : null}
            {salida ? <p role="status" className={styles.success}>Cerraste sesión. Tu tarjeta y tus sellos siguen guardados.</p> : null}
            {desactivada ? <p role="status" className={styles.success}>Tu tarjeta quedó desactivada. Puedes volver a entrar para reactivarla.</p> : null}

            <div className={styles.formBody}>
              {session.status === "not_configured" ? (
                <p role="alert" className={styles.unavailable}><strong>Tarjetas no disponibles.</strong> Este sitio todavía no está configurado para entregarlas.</p>
              ) : !enrollmentOpen && !disabled ? (
                <p role="status" className={styles.unavailable}><strong>Registro cerrado.</strong> Este negocio todavía no abre su programa a clientes. Vuelve a intentarlo más adelante o pregunta al personal.</p>
              ) : disabled ? <ReactivateAccount businessSlug={businessSlug} /> : completing ? (
                <>
                  {noSignups ? <p role="status" className={styles.unavailable}>Verificamos {session.contact ?? "tu contacto"} y no tiene una tarjeta de {theme.businessName}. Si usaste otro correo, entra con ese.</p>
                    : <ProfileForm contactLabel={session.contact} businessSlug={businessSlug} businessName={theme.businessName} />}
                  {noSignups ? null : <p className="mt-5 text-sm leading-6 text-tabaco/80"><strong className="font-semibold text-tabaco">¿Ya tenías tarjeta?</strong> Vas a crear una nueva, sin sellos. Si ya tenías tarjeta, prueba con tu otro correo.</p>}
                  <form action={customerSignOutAction.bind(null, businessSlug)} className={styles.changeContact}>
                    <button type="submit">No soy yo · usar otro correo</button>
                  </form>
                </>
              ) : <AccessFlow phoneEnabled={PHONE_AUTH_ENABLED} />}
            </div>
            {!disabled && !completing && session.status !== "not_configured" ? (
              <p className={styles.formFoot}>Al continuar, podrás revisar el <Link href={paths.privacy}>aviso de privacidad</Link> {noSignups ? "" : " antes de crear tu tarjeta"}.</p>
            ) : null}
          </div>
          <div className={styles.belowForm}>
            <p><span aria-hidden="true">⌁</span> Acceso seguro con código de un solo uso</p>
            <p>¿Trabajas en {theme.businessName}? <Link href="/entrar">Acceso del personal ↗</Link></p>
          </div>
        </section>
      </div>
      <footer className={styles.footer}>Una experiencia de fidelidad impulsada por <a href="https://iautomexa.com">iautomexa</a></footer>
    </main>
  );
}
