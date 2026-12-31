"use client";

import { useActionState, useState } from "react";
import { type BrandState, saveBusinessPrivacy } from "@/actions/business-brand";
import { useKeptForm } from "@/components/ui/useKeptForm";
import { hintClass, inputClass, labelClass } from "@/components/ui/form";
import { BRAND_LIMITS, type BusinessProfile } from "@/domain/customer/business-profile";

const initialState: BrandState = { ok: false, message: "" };

/** Con el programa en pausa lo único editable son los datos del responsable: corregirlos es una obligación legal. */
export function PrivacyForm({ brand }: { brand: BusinessProfile["brand"] }) {
  const [state, action, pending] = useActionState(saveBusinessPrivacy, initialState);
  const form = useKeptForm(state, action);
  const [values, setValues] = useState({ privacyResponsible: brand.privacyResponsible ?? "", privacyAddress: brand.privacyAddress ?? "", privacyEmail: brand.privacyEmail ?? "" });
  const field = (id: keyof typeof values, label: string, type = "text") => (
    <div>
      <label htmlFor={id} className={labelClass}>{label}</label>
      <input id={id} name={id} type={type} value={values[id]} maxLength={BRAND_LIMITS[id]} disabled={pending} className={inputClass}
        onChange={(event) => setValues((current) => ({ ...current, [id]: event.target.value }))} />
    </div>
  );
  return (
    <form {...form} aria-labelledby="privacidad-titulo" className="workspace-card grid min-w-0 gap-5 p-5 sm:p-7">
      <div>
        <h2 id="privacidad-titulo" className="text-xl font-bold text-slate-950">Aviso de privacidad</h2>
        <p className={hintClass}>Puedes corregir estos datos aunque tu programa esté en pausa: son públicos y tus clientes los usan para ejercer sus derechos. El nombre, los textos y las reglas se podrán cambiar cuando tu suscripción esté al corriente.</p>
      </div>
      {field("privacyResponsible", "Responsable (nombre o razón social)")}
      {field("privacyAddress", "Domicilio")}
      {field("privacyEmail", "Correo para asuntos de privacidad", "email")}
      {state.message ? <p role={state.ok ? "status" : "alert"} className={`rounded-xl px-4 py-3 text-sm ${state.ok ? "bg-emerald-50 text-emerald-900" : "bg-rose-50 text-rose-900"}`}>{state.message}</p> : null}
      <button type="submit" disabled={pending} className="workspace-action justify-self-start">{pending ? "Guardando…" : "Guardar datos de privacidad"}</button>
    </form>
  );
}
