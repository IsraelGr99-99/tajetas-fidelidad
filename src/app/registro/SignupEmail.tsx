"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { requestSignupCodeAction } from "@/actions/signup";
import { Field } from "@/components/platform/Field";
import { Captcha, CAPTCHA_SITE_KEY } from "@/components/ui/Captcha";
import { useHydrated } from "@/components/ui/useHydrated";
import { OTP_MAX_LENGTH, emailSchema, otpSchema } from "@/domain/customer/contact";
import { captchaFailedMessage } from "@/lib/auth-errors";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";

const OFFLINE = "No hay conexión con el servidor. Revisa tu internet e inténtalo de nuevo.";

/** Correo y código. Los mensajes son los mismos tenga o no cuenta el correo. */
export function SignupEmail() {
  const router = useRouter();
  const hydrated = useHydrated();
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [captcha, setCaptcha] = useState<string | null>(null);
  const [captchaReset, setCaptchaReset] = useState(0);
  const errorRef = useRef<HTMLParagraphElement>(null);
  const codeRef = useRef<HTMLDivElement>(null);

  useEffect(() => { if (error) errorRef.current?.focus(); }, [error]);
  useEffect(() => { if (sent) codeRef.current?.querySelector("input")?.focus(); }, [sent]);

  function fail(message: string) {
    setBusy(false);
    setError(message);
  }

  async function onEmail(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const parsed = emailSchema.safeParse(email);
    if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? "Correo inválido.");
    if (CAPTCHA_SITE_KEY && !captcha) return fail("Completa la verificación de seguridad.");
    const supabase = createSupabaseBrowserClient();
    if (!supabase) return fail("El registro no está configurado en este entorno.");
    setBusy(true);
    try {
      const check = await requestSignupCodeAction(parsed.data);
      if (!check.ok) return fail(check.message);
      const { error: sendError } = await supabase.auth.signInWithOtp({ email: parsed.data, options: { shouldCreateUser: true, captchaToken: captcha ?? undefined } });
      setCaptchaReset((n) => n + 1);
      if (sendError) {
        return fail(sendError.code === "captcha_failed" ? captchaFailedMessage(sendError.message)
          : sendError.status === 429 ? "Se alcanzó el límite de envíos. Espera unos minutos antes de pedir otro código."
            : "No pudimos enviar el código. Inténtalo de nuevo en un momento.");
      }
      setEmail(parsed.data);
      setSent(true);
      setBusy(false);
    } catch {
      fail(OFFLINE);
    }
  }

  async function onCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const parsed = otpSchema.safeParse(String(new FormData(event.currentTarget).get("code") ?? ""));
    if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? "Código inválido.");
    const supabase = createSupabaseBrowserClient();
    if (!supabase) return;
    setBusy(true);
    try {
      const { error: verifyError } = await supabase.auth.verifyOtp({ email, token: parsed.data, type: "email" });
      if (verifyError) return fail("El código no es correcto o ya caducó.");
      // El servidor decide el siguiente paso con la sesión nueva.
      router.refresh();
    } catch {
      fail(OFFLINE);
    }
  }

  const feedback = <div aria-live="polite">{error ? <p ref={errorRef} tabIndex={-1} role="alert" className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm leading-6 text-red-800 outline-none">{error}</p> : null}</div>;

  if (sent) {
    return (
      <form onSubmit={onCode} noValidate className="mt-6 space-y-5">
        <p role="status" className="break-words text-sm leading-6 text-slate-700">Enviamos un código a <strong className="text-slate-950">{email}</strong>. Puede tardar unos segundos; revisa también la carpeta de spam.</p>
        <div ref={codeRef}><Field id="code" name="code" label="Código de verificación" inputMode="numeric" autoComplete="one-time-code" maxLength={OTP_MAX_LENGTH + 4} required disabled={busy} /></div>
        {feedback}
        <div className="flex flex-col gap-3 sm:flex-row">
          <button type="submit" disabled={busy || !hydrated} className="workspace-action">{busy ? "Verificando…" : "Continuar"}</button>
          <button type="button" disabled={busy} onClick={() => { setSent(false); setError(null); }} className="workspace-action-secondary">Usar otro correo o pedir otro código</button>
        </div>
      </form>
    );
  }
  return (
    <form onSubmit={onEmail} noValidate className="mt-6 space-y-5">
      <Field id="email" name="email" type="email" inputMode="email" autoComplete="email" label="Correo" maxLength={254} required disabled={busy} value={email} onChange={(event) => setEmail(event.target.value)}
        hint="Te enviaremos un código de un solo uso. No necesitas contraseña." />
      <Captcha onToken={setCaptcha} resetKey={captchaReset} />
      {feedback}
      <button type="submit" disabled={busy || !hydrated} className="workspace-action w-full sm:w-auto">{busy ? "Enviando…" : "Enviarme el código"}</button>
    </form>
  );
}
