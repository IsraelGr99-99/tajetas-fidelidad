"use client";

import Link from "next/link";
import { startTransition, useActionState, useEffect, useRef, useState, type FormEvent } from "react";
import type { ActionState } from "@/actions/management";
import { createOwnBusinessAction } from "@/actions/signup";
import { Field } from "@/components/platform/Field";
import { FormMessage } from "@/components/ui/FormMessage";
import { errorTextClass } from "@/components/ui/form";
import { useHydrated } from "@/components/ui/useHydrated";
import { toBusinessSlug } from "@/domain/business/onboarding";
import { TRIAL_DAYS } from "@/domain/subscription/subscription";

const EMPTY = { ownerName: "", name: "", slug: "", branchName: "Principal", stampsRequired: "10", rewardDescription: "" };
type Draft = typeof EMPTY;
const DRAFT_KEY = "loyalty_alta";

/** Lo escrito en esta pestaña, para que recargar no lo borre. No incluye la aceptación de los textos legales. */
function readDraft(): Draft {
  try {
    const saved = JSON.parse(sessionStorage.getItem(DRAFT_KEY) ?? "{}") as Record<string, unknown>;
    return Object.fromEntries(Object.entries(EMPTY).map(([key, value]) => [key, typeof saved[key] === "string" ? saved[key] : value])) as Draft;
  } catch {
    return EMPTY;
  }
}
function saveDraft(draft: Draft | null) {
  try {
    if (draft) sessionStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
    else sessionStorage.removeItem(DRAFT_KEY);
  } catch {
    // Sin almacenamiento (modo privado estricto) solo se pierde la comodidad.
  }
}

export function SignupBusinessForm({ publicPrefix }: { publicPrefix: string }) {
  const hydrated = useHydrated();
  // Al salir de la página (negocio creado o sesión cerrada) el borrador se borra; una recarga no pasa por aquí.
  useEffect(() => () => saveDraft(null), []);
  return <BusinessFields key={hydrated ? "listo" : "servidor"} publicPrefix={publicPrefix} initial={hydrated ? readDraft() : EMPTY} />;
}

function BusinessFields({ publicPrefix, initial }: { publicPrefix: string; initial: Draft }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(createOwnBusinessAction, { ok: false, message: null });
  // Controlados: si la base rechaza el alta, no se pierde lo escrito.
  const [values, setValues] = useState(initial);
  const [accepted, setAccepted] = useState(false);
  const [ownSlug, setOwnSlug] = useState(initial.slug !== "");
  const formRef = useRef<HTMLFormElement>(null);
  const slug = ownSlug ? values.slug : toBusinessSlug(values.name);
  const termsError = state.fieldErrors?.terms;

  useEffect(() => {
    if (state.fieldErrors) formRef.current?.querySelector<HTMLInputElement>("[aria-invalid=true]")?.focus();
  }, [state]);

  const props = (name: keyof typeof values) => ({
    id: name, name, value: name === "slug" ? slug : values[name], error: state.fieldErrors?.[name], readOnly: pending, required: true,
    onChange: (event: { target: { value: string } }) => {
      if (name === "slug") setOwnSlug(event.target.value !== "");
      const next = { ...values, [name]: event.target.value };
      setValues(next);
      saveDraft(next);
    },
  });

  // Con `action` React restablece el formulario al terminar y la casilla aceptada quedaría desmarcada.
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const data = new FormData(event.currentTarget);
    startTransition(() => action(data));
  }

  return (
    <form ref={formRef} onSubmit={submit} noValidate className="mt-6 grid gap-5">
      <Field label="Tu nombre" maxLength={80} autoComplete="name" {...props("ownerName")} />
      <Field label="Nombre del negocio" maxLength={120} autoComplete="organization" {...props("name")} />
      <Field label="Enlace" maxLength={60} autoComplete="off" autoCapitalize="none" spellCheck={false} {...props("slug")}
        hint={`Tus clientes entrarán en ${publicPrefix}${slug || "nombre-del-negocio"}. Elígelo con calma: después solo lo cambia el administrador de la plataforma, y nunca cuando ya haya tarjetas.`} />
      <Field label="Primera sucursal" maxLength={120} autoComplete="off" {...props("branchName")} />
      <Field label="Sellos necesarios" type="number" inputMode="numeric" min={1} max={50} {...props("stampsRequired")} />
      <Field label="Recompensa" maxLength={160} autoComplete="off" placeholder="Un corte de cortesía" {...props("rewardDescription")} hint="Lo que recibe el cliente al completar su tarjeta." />
      <div>
        <label className="flex min-h-11 items-start gap-3 rounded-2xl border border-slate-300 bg-white p-4 text-sm leading-6 text-slate-900">
          <input type="checkbox" name="terms" required checked={accepted} onChange={(event) => setAccepted(event.target.checked)}
            aria-invalid={termsError ? true : undefined} aria-describedby={termsError ? "terms-error" : undefined} className="mt-0.5 h-5 w-5 shrink-0 accent-blue-700" />
          <span>Leí y acepto los <Link href="/terminos" target="_blank" className="font-bold underline underline-offset-4">términos del servicio</Link> y el <Link href="/privacidad" target="_blank" className="font-bold underline underline-offset-4">aviso de privacidad</Link>. Ambos son un borrador y pueden cambiar; guardamos la versión y la fecha que aceptas.</span>
        </label>
        {termsError ? <p id="terms-error" className={errorTextClass}>{termsError}</p> : null}
      </div>
      <p className="text-sm leading-6 text-slate-600">La prueba dura {TRIAL_DAYS} días y empieza al crear el negocio. No pedimos ningún dato de pago. Tus clientes no podrán registrarse hasta que completes tus datos de privacidad y lo abras tú.</p>
      <FormMessage state={state} />
      <button type="submit" disabled={pending} className="workspace-action w-full sm:w-auto sm:justify-self-start">{pending ? "Creando…" : "Crear mi negocio"}</button>
    </form>
  );
}
