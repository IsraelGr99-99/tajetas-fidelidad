"use client";

import { useActionState, useState } from "react";
import { type BrandState, saveBusinessBrand } from "@/actions/business-brand";
import { ProgramIntro } from "@/components/customer/ProgramIntro";
import { useKeptForm } from "@/components/ui/useKeptForm";
import { hintClass, inputClass, labelClass } from "@/components/ui/form";
import type { PublicRule } from "@/domain/customer/public-rule";
import { BRAND_LIMITS, type BusinessProfile, publicTexts } from "@/domain/customer/business-profile";

const initialState: BrandState = { ok: false, message: "" };
type Field = keyof typeof BRAND_LIMITS;

export function BrandForm({ profile, rule }: { profile: BusinessProfile; rule: PublicRule | null }) {
  const [state, action, pending] = useActionState(saveBusinessBrand, initialState);
  const form = useKeptForm(state, action);
  const [values, setValues] = useState<Record<Field, string>>({
    name: profile.theme.businessName,
    headline: profile.brand.headline ?? "",
    description: profile.brand.description ?? "",
    cta: profile.brand.cta ?? "",
    terms: profile.brand.terms ?? "",
    privacyResponsible: profile.brand.privacyResponsible ?? "",
    privacyAddress: profile.brand.privacyAddress ?? "",
    privacyEmail: profile.brand.privacyEmail ?? "",
  });
  const name = values.name.trim() || profile.theme.businessName;
  const generic = publicTexts(name, { headline: null, description: null, cta: null });

  const field = (id: Field, label: string, options: { hint?: string; placeholder?: string; rows?: number; type?: string } = {}) => {
    const props = {
      id, name: id, value: values[id], maxLength: BRAND_LIMITS[id], disabled: pending, placeholder: options.placeholder,
      "aria-describedby": options.hint ? `${id}-hint` : undefined, className: inputClass,
      onChange: (event: { target: { value: string } }) => setValues((current) => ({ ...current, [id]: event.target.value })),
    };
    return (
      <div>
        <label htmlFor={id} className={labelClass}>{label}</label>
        {options.rows ? <textarea {...props} rows={options.rows} className={`${inputClass} py-2.5`} /> : <input {...props} type={options.type ?? "text"} required={id === "name"} minLength={id === "name" ? 2 : undefined} />}
        {options.hint ? <p id={`${id}-hint`} className={hintClass}>{options.hint}</p> : null}
      </div>
    );
  };

  return (
    <div className="grid items-start gap-7 xl:grid-cols-2">
      <form {...form} className="workspace-card grid min-w-0 gap-8 p-5 sm:p-7">
        <fieldset className="grid min-w-0 gap-5">
          <legend className="mb-4 text-xl font-bold text-slate-950">Página pública</legend>
          {field("name", "Nombre del negocio", { hint: "Aparece en la tarjeta, el acceso y Wallet. El enlace público no cambia." })}
          {field("headline", "Título", { placeholder: generic.headline })}
          {field("description", "Descripción", { rows: 3, placeholder: generic.description, hint: "Se muestra en un solo párrafo: si das Enter, el salto se guarda como un espacio." })}
          {field("cta", "Texto del botón", { placeholder: generic.cta })}
          {field("terms", "Condiciones del programa", { rows: 5, hint: "Opcional. Vigencia y límites generales. Qué compras suman sello y las condiciones de la recompensa se escriben en Programa. Tú eres responsable de este texto." })}
        </fieldset>
        <fieldset className="grid min-w-0 gap-5">
          <legend className="mb-1 text-xl font-bold text-slate-950">Aviso de privacidad</legend>
          <p className="text-sm leading-6 text-slate-600">Son datos públicos: los verá cualquiera que abra tu aviso. El aviso completo es un borrador que debe revisar un abogado.</p>
          {field("privacyResponsible", "Responsable (nombre o razón social)")}
          {field("privacyAddress", "Domicilio")}
          {field("privacyEmail", "Correo para asuntos de privacidad", { type: "email" })}
        </fieldset>
        {state.message ? <p role={state.ok ? "status" : "alert"} className={`rounded-xl px-4 py-3 text-sm ${state.ok ? "bg-emerald-50 text-emerald-900" : "bg-rose-50 text-rose-900"}`}>{state.message}</p> : null}
        <button type="submit" disabled={pending} className="workspace-action justify-self-start">{pending ? "Guardando…" : "Guardar cambios"}</button>
      </form>
      <section aria-labelledby="vista-previa" className="min-w-0 rounded-[1.5rem] border border-slate-200 bg-[#f3f6fb] p-5 sm:p-7">
        <h2 id="vista-previa" className="workspace-kicker">Vista previa</h2>
        <div className="mt-5">
          <ProgramIntro preview profile={{ theme: { ...profile.theme, businessName: name }, brand: values, rule, enrollmentOpen: true, configured: true }} />
        </div>
      </section>
    </div>
  );
}
