"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import type { ActionState } from "@/actions/management";
import { createBusinessAction } from "@/actions/platform";
import { FormMessage } from "@/components/ui/FormMessage";
import { toBusinessSlug } from "@/domain/business/onboarding";
import { TRIAL_DAYS } from "@/domain/subscription/subscription";
import { Field } from "./Field";

export function CreateBusinessForm({ publicPrefix }: { publicPrefix: string }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(createBusinessAction, { ok: false, message: null });
  // Controlados: si la base rechaza el alta, no se pierde lo escrito.
  const [values, setValues] = useState({ name: "", slug: "", branchName: "Principal", stampsRequired: "10", rewardDescription: "", ownerName: "", ownerEmail: "" });
  const [ownSlug, setOwnSlug] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const slug = ownSlug ? values.slug : toBusinessSlug(values.name);

  useEffect(() => {
    if (state.fieldErrors) formRef.current?.querySelector<HTMLInputElement>("[aria-invalid=true]")?.focus();
  }, [state]);

  const props = (name: keyof typeof values) => ({
    id: name, name, value: name === "slug" ? slug : values[name], error: state.fieldErrors?.[name], disabled: pending, required: true,
    onChange: (event: { target: { value: string } }) => {
      if (name === "slug") setOwnSlug(event.target.value !== "");
      setValues((current) => ({ ...current, [name]: event.target.value }));
    },
  });

  return (
    <form ref={formRef} action={action} noValidate className="workspace-card grid gap-8 p-5 sm:p-7">
      <fieldset className="grid min-w-0 gap-5">
        <legend className="mb-4 text-xl font-bold text-slate-950">Negocio</legend>
        <Field label="Nombre del negocio" maxLength={120} autoComplete="off" {...props("name")} />
        <Field label="Enlace" maxLength={60} autoComplete="off" autoCapitalize="none" spellCheck={false} {...props("slug")}
          hint={`Quedará así: ${publicPrefix}${slug || "nombre-del-negocio"}. Se puede cambiar hasta que haya una tarjeta.`} />
        <Field label="Primera sucursal" maxLength={120} autoComplete="off" {...props("branchName")} />
      </fieldset>
      <fieldset className="grid min-w-0 gap-5">
        <legend className="mb-4 text-xl font-bold text-slate-950">Programa inicial</legend>
        <Field label="Sellos necesarios" type="number" inputMode="numeric" min={1} max={50} {...props("stampsRequired")} />
        <Field label="Recompensa" maxLength={160} placeholder="Un corte de cortesía" {...props("rewardDescription")} hint="El dueño puede cambiar la regla después, en Programa." />
      </fieldset>
      <fieldset className="grid min-w-0 gap-5">
        <legend className="mb-4 text-xl font-bold text-slate-950">Persona dueña</legend>
        <Field label="Nombre" maxLength={80} autoComplete="off" {...props("ownerName")} />
        <Field label="Correo" type="email" maxLength={254} autoComplete="off" {...props("ownerEmail")} hint="Con este correo entrará a su consola. Debe ser del cliente, no tuyo." />
      </fieldset>
      <p className="text-sm leading-6 text-slate-600">El negocio nace con el registro de clientes cerrado. Lo abres tú o la persona dueña cuando su aviso de privacidad esté completo y revisado. Su prueba de {TRIAL_DAYS} días empieza al crearlo; puedes extenderla en su detalle.</p>
      <FormMessage state={state} />
      <button type="submit" disabled={pending} className="workspace-action w-full sm:w-auto sm:justify-self-start">{pending ? "Creando…" : "Crear negocio e invitar al dueño"}</button>
    </form>
  );
}
