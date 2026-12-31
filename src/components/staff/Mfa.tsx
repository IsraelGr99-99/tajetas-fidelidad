"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { CODE_ERRORS, PLATFORM_CONTACT, codeResult, sixDigits, verifyAnyDevice } from "@/domain/auth/devices";
import { LOGIN_PATH } from "@/domain/staff/routes";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";

const fieldClass =
  "mt-2 block min-h-12 w-full max-w-xs rounded-xl border border-tabaco/25 bg-papel px-4 text-center font-mono text-2xl tracking-[0.3em] text-tinta outline-none focus:border-tabaco focus-visible:outline-3 focus-visible:outline-arcilla";

const challengeFieldClass =
  "mt-2 block min-h-14 w-full rounded-2xl border border-slate-200 bg-white px-4 text-center font-mono text-2xl tracking-[0.3em] text-slate-950 outline-none transition focus:border-blue-600 focus:ring-4 focus:ring-blue-600/15";

export function MfaError({ children }: { children: string | null }) {
  return <div aria-live="polite">{children ? <div role="alert" className="mt-3 rounded-xl border border-alerta/30 bg-alerta/5 px-4 py-3 text-sm leading-6 text-alerta">
    <p>{children}</p>
    {children === CODE_ERRORS.session_ended ? <button type="button" onClick={signInAgain} className="mt-1 min-h-11 font-bold underline underline-offset-4">Entrar de nuevo</button> : null}
  </div> : null}</div>;
}

/** La sesión ya no existe en Auth, pero su cookie sí: sin borrarla, `/entrar` devolvería a la consola. */
async function signInAgain() {
  await createSupabaseBrowserClient()?.auth.signOut({ scope: "local" }).catch(() => undefined);
  window.location.assign(LOGIN_PATH);
}

/** ¿La sesión necesita completar el segundo paso (aal1 → aal2)? */
export async function needsSecondFactor(): Promise<boolean> {
  const supabase = createSupabaseBrowserClient();
  if (!supabase) return false;
  const { data } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  return data?.currentLevel === "aal1" && data?.nextLevel === "aal2";
}

/** Paso de código de la app autenticadora (después de la contraseña o el código por correo). Vale cualquiera de sus dispositivos. */
export function MfaChallenge({ onDone }: { onDone: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const code = sixDigits(new FormData(event.currentTarget).get("totp"));
    if (!code) return setError("Escribe los 6 dígitos de tu app de autenticación.");
    const supabase = createSupabaseBrowserClient();
    if (!supabase) return;
    setBusy(true);
    setError(null);
    const result = await verifyAnyDevice(supabase, code).catch(() => "unavailable" as const);
    setBusy(false);
    if (result !== "ok") return setError(CODE_ERRORS[result]);
    onDone();
  }

  return (
    <div className="space-y-5">
      <form onSubmit={submit} noValidate className="space-y-4">
        <p className="text-sm leading-6 text-slate-600">Abre tu app de autenticación (Google Authenticator, Microsoft Authenticator u otra) y escribe el código de Loyalty. Sirve el de cualquiera de tus dispositivos registrados.</p>
        <div>
          <label htmlFor="totp" className="block text-sm font-semibold text-slate-800">
            Código de 6 dígitos
          </label>
          <input id="totp" name="totp" inputMode="numeric" autoComplete="one-time-code" maxLength={8} autoFocus required className={challengeFieldClass} />
        </div>
        <MfaError>{error}</MfaError>
        <button type="submit" disabled={busy} className="inline-flex min-h-13 w-full items-center justify-center rounded-full bg-[#2949da] px-6 text-base font-bold text-white shadow-[0_10px_24px_-10px_rgb(41_73_218/.7)] transition hover:bg-[#1f3bc0] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-orange-400 disabled:cursor-wait disabled:opacity-80">
          {busy ? "Verificando…" : "Verificar"}
        </button>
      </form>
      <LostPhone />
    </div>
  );
}

function LostPhone() {
  return (
    <details className="group rounded-2xl border border-slate-200 bg-slate-50 text-sm leading-6 text-slate-700">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-4 font-bold text-slate-900 [&::-webkit-details-marker]:hidden">Perdí mi teléfono<span aria-hidden="true" className="transition group-open:rotate-180">▾</span></summary>
      <div className="space-y-3 px-4 pb-4">
        <p><strong>1. Prueba con tu otro dispositivo.</strong> Si registraste uno de respaldo (otro teléfono o una tableta), escribe aquí el código que muestra. Si cambiaste de teléfono y tu app guarda copia en tu cuenta de Google o Microsoft, instálala y revisa si tus códigos volvieron.</p>
        <p><strong>2. Si no tienes otro, escríbenos.</strong> Podemos quitar el segundo paso de tu cuenta después de comprobar que eres tú. Ten a la mano:</p>
        <ul className="list-disc space-y-1 pl-5">
          <li>El nombre de tu negocio y el correo con que entras. Escríbenos desde ese correo.</li>
          <li>Un teléfono donde podamos llamarte. Te marcaremos a un número que ya conozcamos o que el negocio publique.</li>
          <li>Datos que solo tu negocio sabe: cuándo lo registraste, tus sucursales o la fecha e importe de tu último pago.</li>
        </ul>
        <p>Nunca te pediremos tu contraseña ni códigos: no se los des a nadie. Tus clientes y sus sellos no se pierden, y tu equipo puede seguir atendiendo.</p>
        <a href={PLATFORM_CONTACT} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center font-bold text-blue-700 underline underline-offset-4">Escribir a la plataforma ↗</a>
      </div>
    </details>
  );
}

type Enrolling = { factorId: string; qr: string; secret: string; uri: string };

/**
 * Inscribe un dispositivo con nombre: QR para otro teléfono, y clave o enlace para quien usa uno solo.
 * Al confirmar el primer código, Supabase deja la sesión en aal2.
 */
export function EnrollDevice({ name, trigger, onEnrolled }: { name: string; trigger: string; onEnrolled: () => void }) {
  const [setup, setSetup] = useState<Enrolling | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState<"yes" | "no" | null>(null);

  async function start() {
    const supabase = createSupabaseBrowserClient();
    if (!supabase) return;
    setBusy(true);
    setError(null);
    // Limpia intentos anteriores sin terminar.
    const { data: list } = await supabase.auth.mfa.listFactors();
    for (const f of list?.all ?? []) if (f.status === "unverified") await supabase.auth.mfa.unenroll({ factorId: f.id });
    const { data, error: enrollError } = await supabase.auth.mfa.enroll({ factorType: "totp", friendlyName: name, issuer: "Loyalty" });
    setBusy(false);
    if (enrollError?.code === "mfa_factor_name_conflict") return setError("Ya tienes un dispositivo con ese nombre. Usa otro para distinguirlos.");
    if (enrollError && codeResult(enrollError) === "session_ended") return setError(CODE_ERRORS.session_ended);
    if (enrollError || !data) return setError("No se pudo iniciar la activación. Actualiza la página e intenta de nuevo; si sigue fallando, avísanos.");
    setSetup({ factorId: data.id, qr: data.totp.qr_code, secret: data.totp.secret, uri: data.totp.uri });
  }

  async function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!setup) return;
    const code = sixDigits(new FormData(event.currentTarget).get("totp"));
    if (!code) return setError("Escribe los 6 dígitos que muestra la app.");
    const supabase = createSupabaseBrowserClient();
    if (!supabase) return;
    setBusy(true);
    setError(null);
    const { error: verifyError } = await supabase.auth.mfa.challengeAndVerify({ factorId: setup.factorId, code });
    setBusy(false);
    const result = codeResult(verifyError);
    if (result !== "ok") return setError(CODE_ERRORS[result]);
    onEnrolled();
  }

  async function copy(secret: string) {
    setCopied(await navigator.clipboard.writeText(secret).then(() => "yes" as const, () => "no" as const));
  }

  if (!setup) return <>
    <button type="button" onClick={start} disabled={busy} className="btn btn-oscuro mt-4 disabled:opacity-70">{busy ? "Preparando…" : trigger}</button>
    <MfaError>{error}</MfaError>
  </>;

  return (
    <form onSubmit={confirm} noValidate className="mt-5 space-y-6">
      <section className="space-y-3">
        <h3 className="text-lg font-bold text-tabaco">1. Instala una app de códigos</h3>
        <p className="leading-7 text-tabaco/80">Usa <strong>Google Authenticator</strong> o <strong>Microsoft Authenticator</strong>: son gratis en la tienda de apps de tu teléfono. Si ya tienes otra, también sirve.</p>
      </section>

      <section className="space-y-3">
        <h3 className="text-lg font-bold text-tabaco">2. Agrega Loyalty a la app</h3>
        <div className="grid gap-4 md:grid-cols-2">
          <div className="min-w-0 rounded-2xl border border-tabaco/15 p-4 pointer-coarse:order-2">
            <p className="font-semibold text-tabaco">Si la app está en otro dispositivo</p>
            <p className="mt-1 text-sm leading-6 text-tabaco/80">En la app toca + y «Escanear código QR».</p>
            {/* El QR lo genera Supabase Auth como SVG en data URL. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={setup.qr} alt="Código QR para tu app de autenticación" className="mt-3 h-44 w-44 rounded-2xl bg-white p-2" />
          </div>
          <div className="min-w-0 rounded-2xl border border-tabaco/15 p-4">
            <p className="font-semibold text-tabaco">Si usas este mismo teléfono</p>
            <a href={setup.uri} className="btn btn-oscuro mt-3 hidden w-full pointer-coarse:inline-flex">Abrir en mi app</a>
            <p className="mt-3 hidden text-sm font-semibold text-tabaco pointer-coarse:block">Si no se abre, hazlo a mano:</p>
            <ol className="mt-3 list-decimal space-y-1 pl-5 text-sm leading-6 text-tabaco/80">
              <li>Copia esta clave.</li>
              <li>En la app toca + y «Ingresar clave de configuración».</li>
              <li>En nombre escribe Loyalty, pega la clave y deja «Basada en el tiempo».</li>
              <li>Vuelve a esta pantalla sin cerrarla.</li>
            </ol>
            <p className="dato mt-3 break-all rounded-xl bg-crema px-3 py-2 text-sm text-tabaco">{setup.secret}</p>
            <button type="button" onClick={() => copy(setup.secret)} className="btn mt-2 border border-tabaco/25 text-tabaco hover:border-tabaco">Copiar clave</button>
            <p role="status" className="mt-1 min-h-6 text-sm text-tabaco">{copied === "yes" ? "Clave copiada. No la compartas." : copied === "no" ? "No se pudo copiar. Mantén presionada la clave para seleccionarla." : ""}</p>
          </div>
        </div>
      </section>

      <section>
        <h3 className="text-lg font-bold text-tabaco"><label htmlFor="totp-setup">3. Escribe el código de 6 dígitos que muestra la app</label></h3>
        <input id="totp-setup" name="totp" inputMode="numeric" autoComplete="one-time-code" maxLength={8} required className={fieldClass} />
        <MfaError>{error}</MfaError>
        <button type="submit" disabled={busy} className="btn btn-oscuro mt-4 disabled:opacity-70">
          {busy ? "Verificando…" : "Confirmar y activar"}
        </button>
      </section>
    </form>
  );
}

/**
 * Primera inscripción (TOTP). Obligatoria para owner/admin (ADR-032). Los demás dispositivos se agregan en `MfaDevices`.
 * `onEnabled` se llama al confirmar el primer código.
 */
export function MfaSetup({ onEnabled }: { onEnabled?: () => void } = {}) {
  const router = useRouter();
  const [state, setState] = useState<"loading" | "off" | "on" | "ended">("loading");

  useEffect(() => {
    const supabase = createSupabaseBrowserClient();
    if (!supabase) return;
    void supabase.auth.mfa.listFactors().then(({ data, error }) => setState(error && codeResult(error) === "session_ended" ? "ended" : data?.totp?.length ? "on" : "off"));
  }, []);

  return (
    <section aria-labelledby="mfa-titulo" className="rounded-3xl bg-papel p-6">
      <h2 id="mfa-titulo" className="text-2xl text-tabaco">
        Verificación en dos pasos
      </h2>
      {state === "loading" ? <p className="mt-2 text-tabaco/75">Revisando…</p> : null}
      {state === "ended" ? <MfaError>{CODE_ERRORS.session_ended}</MfaError> : null}
      {state === "on" ? <p className="mt-2 leading-7 text-tabaco/80">Activada. Cada vez que inicies sesión te pediremos el código de tu app además de la contraseña o el código por correo.</p> : null}
      {state === "off" ? (
        <>
          <p className="mt-2 leading-7 text-tabaco/80">
            Es obligatoria para propietarios y administración: protege clientes, programa y personal. Aunque alguien obtenga tu contraseña, no podrá entrar sin tu teléfono.
          </p>
          <EnrollDevice name="Mi teléfono" trigger="Activar verificación en dos pasos" onEnrolled={() => {
            setState("on");
            if (onEnabled) onEnabled();
            else router.refresh();
          }} />
        </>
      ) : null}
    </section>
  );
}
