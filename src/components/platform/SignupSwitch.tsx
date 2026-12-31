import { setSignupsAction } from "@/actions/platform";
import { ConfirmAction } from "./ConfirmAction";
import { ReasonField } from "./ReasonField";

const HINT = "De 5 a 300 caracteres. Queda en la bitácora de la plataforma.";

/** Interruptor global de /registro. Nace cerrado: faltan los textos legales definitivos (ADR-043). */
export function SignupSwitch({ status }: { status: "open" | "closed" | "unavailable" | "not_configured" }) {
  return (
    <section aria-labelledby="registro-negocios" className="workspace-card p-5 sm:p-7">
      <h2 id="registro-negocios" className="text-xl font-bold text-slate-950">Registro de negocios{status === "open" ? ": abierto" : status === "closed" ? ": cerrado" : ""}</h2>
      {status === "open" ? <>
        <p className="mb-4 mt-2 leading-7 text-slate-700">Cualquier persona puede registrar su negocio en /registro y empezar su prueba. La portada muestra el enlace.</p>
        <ConfirmAction key="cerrar" action={setSignupsAction} fields={{ open: "false" }} trigger="Cerrar registro de negocios" title="¿Cerrar el registro de negocios?" confirm="Sí, cerrar" danger>
          <p>Nadie podrá registrar un negocio nuevo por su cuenta. Los que ya existen no cambian y tú puedes seguir agregando negocios aquí.</p>
          <ReasonField hint={HINT} />
        </ConfirmAction>
      </> : status === "closed" ? <>
        <p className="mb-4 mt-2 leading-7 text-slate-700">Nadie puede registrarse por su cuenta. Los términos y el aviso de privacidad de la plataforma siguen en borrador.</p>
        <ConfirmAction key="abrir" action={setSignupsAction} fields={{ open: "true" }} trigger="Abrir registro de negocios" title="¿Abrir el registro de negocios?" confirm="Sí, abrir">
          <p>Hazlo solo cuando los textos legales definitivos estén publicados y la verificación de seguridad (Turnstile) esté activa en Supabase.</p>
          <ReasonField hint={HINT} />
        </ConfirmAction>
      </> : <p className="mt-2 leading-7 text-slate-700">No se pudo consultar si está abierto. Actualiza la página.</p>}
    </section>
  );
}
