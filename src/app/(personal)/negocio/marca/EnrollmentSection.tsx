import Link from "next/link";
import { setOwnEnrollmentAction } from "@/actions/management";
import { ConfirmAction } from "@/components/platform/ConfirmAction";
import { FeedbackProvider } from "@/components/platform/Feedback";
import { type BusinessProfile, missingPrivacyData } from "@/domain/customer/business-profile";

/**
 * El dueño abre el registro de sus clientes: es el responsable de esos datos. Los requisitos
 * (aviso completo y revisión legal confirmada) los exige la base, igual que en el panel (ADR-043).
 */
export function EnrollmentSection({ profile, isOwner, paused, privacyHref }: { profile: Pick<BusinessProfile, "brand" | "enrollmentOpen">; isOwner: boolean; paused: boolean; privacyHref: string }) {
  const missing = missingPrivacyData(profile.brand);
  const text = "leading-7 text-slate-700";
  return (
    <section aria-labelledby="registro-clientes" className="workspace-card p-5 sm:p-7">
      <h2 id="registro-clientes" className="mb-3 text-xl font-bold text-slate-950">Registro de clientes: {profile.enrollmentOpen ? "abierto" : "cerrado"}</h2>
      <FeedbackProvider>
        {!isOwner ? <p className={text}>{profile.enrollmentOpen ? "Cualquier persona con el enlace o el código QR puede sacar su tarjeta." : "Nadie puede sacar su tarjeta todavía."} Solo el propietario puede cambiarlo.</p>
          : profile.enrollmentOpen ? <>
            <p className={`mb-4 ${text}`}>Cualquier persona con el enlace o el código QR puede sacar su tarjeta.</p>
            <ConfirmAction key="cerrar" action={setOwnEnrollmentAction} fields={{ open: "false" }} trigger="Cerrar registro" title="¿Cerrar el registro de clientes?" confirm="Sí, cerrar" danger>
              <p>Nadie podrá sacar una tarjeta nueva. Quienes ya tienen la suya y no han iniciado sesión tampoco podrán entrar mientras esté cerrado.</p>
              <p>No se borra ninguna tarjeta ni ningún sello.</p>
            </ConfirmAction>
          </> : paused ? <p className={text}>Ahora no se puede abrir porque tu programa está en pausa. Revisa <Link href="/negocio/suscripcion" className="font-semibold text-blue-700 underline underline-offset-4">tu suscripción</Link>.</p>
            : missing.length ? <p className={text}>Todavía no se puede abrir. Completa y guarda arriba: <strong>{missing.join(", ")}</strong>.</p>
              : <>
                <p className={`mb-4 ${text}`}>Tus datos de privacidad están completos. Antes de abrir, pide a un abogado que revise <Link href={privacyHref} target="_blank" className="font-semibold text-blue-700 underline underline-offset-4">tu aviso de privacidad</Link>.</p>
                <ConfirmAction key="abrir" action={setOwnEnrollmentAction} fields={{ open: "true" }} trigger="Abrir registro" title="¿Abrir el registro de clientes?" confirm="Sí, abrir registro"
                  checkLabel="Confirmo que un abogado revisó el aviso de privacidad de mi negocio.">
                  <p>Desde ahora recibirás datos personales de tus clientes y serás el responsable de cuidarlos. Tu cuenta, la fecha y esta confirmación quedan registradas.</p>
                  <dl className="space-y-1 break-words">
                    <div><dt className="inline font-bold">Responsable: </dt><dd className="inline">{profile.brand.privacyResponsible}</dd></div>
                    <div><dt className="inline font-bold">Domicilio: </dt><dd className="inline">{profile.brand.privacyAddress}</dd></div>
                    <div><dt className="inline font-bold">Correo: </dt><dd className="inline">{profile.brand.privacyEmail}</dd></div>
                  </dl>
                </ConfirmAction>
              </>}
      </FeedbackProvider>
    </section>
  );
}
