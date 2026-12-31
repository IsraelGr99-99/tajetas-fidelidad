"use client";

import Link from "next/link";
import { startTransition, useActionState, useEffect, useRef, type FormEvent, type ReactNode } from "react";
import { acceptPlatformTermsAction, openPortalAction, startCheckoutAction, type RedirectState } from "@/actions/billing";
import type { ActionState } from "@/actions/management";
import { FormMessage } from "@/components/ui/FormMessage";

const idle: RedirectState = { ok: false, message: null };

/**
 * El servidor devuelve la dirección y el navegador va a ella. No es una redirección de formulario porque la política
 * de seguridad del sitio solo permite enviar formularios a sí mismo.
 */
function RedirectForm({ action, fields, children, pendingLabel, className }: {
  action: (prev: RedirectState, formData: FormData) => Promise<RedirectState>; fields: Record<string, string>; children: ReactNode; pendingLabel: string; className: string;
}) {
  const [state, run, pending] = useActionState(action, idle);
  const result = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (state.url) window.location.assign(state.url);
    else if (state.message) result.current?.focus();
  }, [state]);
  const leaving = pending || Boolean(state.url);
  return (
    <form action={run} className="space-y-3">
      {Object.entries(fields).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
      <button type="submit" disabled={leaving} className={`${className} w-full sm:w-auto`}>{leaving ? pendingLabel : children}</button>
      <div ref={result} tabIndex={-1} className="outline-none"><FormMessage state={state} /></div>
    </form>
  );
}

export const CheckoutButton = ({ businessId, chargeNow }: { businessId: string; chargeNow: boolean }) => (
  <RedirectForm action={startCheckoutAction} fields={{ businessId, chargeNow: String(chargeNow) }} pendingLabel="Abriendo Stripe…" className="workspace-action">
    {chargeNow ? "Pagar en Stripe" : "Registrar mi tarjeta en Stripe"}
  </RedirectForm>
);

export const PortalButton = ({ businessId, primary, children }: { businessId: string; primary?: boolean; children: ReactNode }) => (
  <RedirectForm action={openPortalAction} fields={{ businessId }} pendingLabel="Abriendo Stripe…" className={primary ? "workspace-action" : "workspace-action-secondary"}>{children}</RedirectForm>
);

export function TermsForm({ businessId }: { businessId: string }) {
  const [state, run, pending] = useActionState<ActionState, FormData>(acceptPlatformTermsAction, idle);
  // Con `action` React desmarcaría la casilla tras un rechazo.
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    startTransition(() => run(data));
  };
  return (
    <form onSubmit={submit} className="space-y-4">
      <input type="hidden" name="businessId" value={businessId} />
      <label className="flex min-h-11 items-start gap-3 rounded-xl border border-slate-300 bg-white p-3 text-sm font-semibold leading-6 text-slate-900">
        <input type="checkbox" name="terms" required className="mt-0.5 h-5 w-5 shrink-0 accent-blue-700" />
        <span>Acepto los <Link href="/terminos" target="_blank" className="underline underline-offset-4">términos del servicio</Link> y el <Link href="/privacidad" target="_blank" className="underline underline-offset-4">aviso de privacidad</Link> de la plataforma. Ambos son borrador.</span>
      </label>
      <button type="submit" disabled={pending} className="workspace-action w-full sm:w-auto">{pending ? "Guardando…" : "Aceptar y continuar"}</button>
      <FormMessage state={state} />
    </form>
  );
}
