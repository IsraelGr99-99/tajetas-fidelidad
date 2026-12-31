"use client";

import { type ReactNode, useActionState, useState } from "react";
import { type ActionState, publishCampaignAction } from "@/actions/management";
import { FormMessage } from "@/components/ui/FormMessage";
import { errorTextClass, hintClass, inputClass, labelClass } from "@/components/ui/form";
import { useKeptForm } from "@/components/ui/useKeptForm";
import { PROGRAM_LIMITS, fewerStampsWarning } from "@/domain/loyalty/campaign";

export type CampaignValues = {
  campaignId: string;
  name: string;
  rewardDescription: string;
  rewardConditions: string | null;
  stampConditions: string | null;
  stampsRequired: number;
  stampsPerPurchase: number;
  minSecondsBetweenEarns: number;
  maxEarnsPerDay: number;
};

/** Publica una nueva versión inmutable; la anterior queda en el historial. */
export function CampaignForm({ current, first = false, locked = false }: {
  current: CampaignValues;
  /** Primera regla que publica el negocio: no hay nada que justificar (QA-26). */
  first?: boolean;
  /** El programa está en pausa y la base rechazaría el cambio; la página explica por qué. */
  locked?: boolean;
}) {
  const [state, action, pending] = useActionState<ActionState, FormData>(publishCampaignAction, { ok: false, message: null });
  const form = useKeptForm(state, action, "reason");
  const [stamps, setStamps] = useState(String(current.stampsRequired));
  const warning = fewerStampsWarning(current.stampsRequired, stamps);
  const errors = state.fieldErrors ?? {};
  const typed = state.values;

  /** Etiqueta, ayuda y error ligados al campo para lectores de pantalla. */
  function field(name: string, label: string, value: string | number, options: { hint?: string; rows?: number; number?: [number, number]; max?: number; optional?: boolean; onChange?: (value: string) => void; describedBy?: string } = {}) {
    const id = `programa-${name}`;
    const error = errors[name];
    const common = {
      id, name, defaultValue: typed?.[name] ?? String(value), required: !options.optional, maxLength: options.max,
      onChange: options.onChange && ((event: { target: { value: string } }) => options.onChange?.(event.target.value)),
      "aria-invalid": error ? true : undefined,
      "aria-describedby": [options.hint ? `${id}-ayuda` : null, error ? `${id}-error` : null, options.describedBy].filter(Boolean).join(" ") || undefined,
    };
    return (
      <div className={options.rows ? "sm:col-span-2" : undefined}>
        <label htmlFor={id} className={labelClass}>{label}{options.optional ? <span className="font-normal"> (opcional)</span> : null}</label>
        {options.rows
          ? <textarea {...common} rows={options.rows} className={`${inputClass} py-2`} />
          : <input {...common} {...(options.number ? { type: "number", inputMode: "numeric" as const, min: options.number[0], max: options.number[1], maxLength: undefined } : {})} className={inputClass} />}
        {options.hint ? <p id={`${id}-ayuda`} className={hintClass}>{options.hint}</p> : null}
        {error ? <p id={`${id}-error`} className={errorTextClass}>{error}</p> : null}
      </div>
    );
  }

  return (
    <form {...form}>
      <fieldset disabled={locked} aria-describedby={locked ? "programa-en-pausa" : undefined} className="min-w-0 space-y-6 disabled:opacity-60">
      <legend className="sr-only">Regla del programa</legend>
      <input type="hidden" name="campaignId" value={current.campaignId} />
      <Group title="Recompensa">
        {field("name", "Nombre del programa", current.name, { max: PROGRAM_LIMITS.name })}
        {field("stampsRequired", "Sellos necesarios", current.stampsRequired, { number: [1, PROGRAM_LIMITS.stamps], onChange: setStamps, describedBy: "menos-sellos" })}
        {field("rewardDescription", "Recompensa", current.rewardDescription, { max: PROGRAM_LIMITS.reward, hint: "Qué recibe el cliente. Por ejemplo: Un café gratis." })}
        {field("rewardConditions", "Condiciones de la recompensa", current.rewardConditions ?? "", { rows: 3, max: PROGRAM_LIMITS.conditions, optional: true, hint: "Tamaño, horario o vigencia. Por ejemplo: Un café regular de hasta 12 oz. Quien ya la ganó conserva las condiciones de ese momento." })}
      </Group>
      <Group title="Sellos">
        {field("stampConditions", "Qué compras suman sello", current.stampConditions ?? "", { rows: 3, max: PROGRAM_LIMITS.conditions, hint: "Lo ven el cliente en su tarjeta y el personal antes de sumar. Por ejemplo: Cualquier corte o servicio de barba pagado. No participan cortesías." })}
        {field("stampsPerPurchase", "Sellos máximos por visita", current.stampsPerPurchase, { number: [1, PROGRAM_LIMITS.perVisit], hint: "Con 1, el personal solo confirma. Con más de 1, elige cuántos dar." })}
        {field("minMinutesBetweenEarns", "Espera entre visitas (minutos)", Math.round(current.minSecondsBetweenEarns / 60), { number: [0, PROGRAM_LIMITS.waitMinutes], hint: "Tiempo mínimo para que una tarjeta vuelva a sumar." })}
        {field("maxEarnsPerDay", "Visitas con sello por día", current.maxEarnsPerDay, { number: [1, PROGRAM_LIMITS.perDay], hint: "Máximo por tarjeta." })}
      </Group>
      <div id="menos-sellos" role="status" className="empty:hidden">
        {warning ? <p className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm leading-6 text-amber-950">{warning}</p> : null}
      </div>
      {first ? null : <div className="grid gap-4 sm:grid-cols-2">
        {field("reason", "Motivo del cambio", "", { rows: 2, max: 300, hint: "Queda guardado en el historial de versiones." })}
      </div>}

      <FormMessage state={state} />
      <button type="submit" disabled={pending} className="btn btn-oscuro disabled:opacity-70">
        {pending ? "Publicando…" : first ? "Publicar mi programa" : "Publicar nueva versión"}
      </button>
      </fieldset>
    </form>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="rounded-2xl border border-tabaco/15 p-4 sm:p-5">
      <legend className="px-1 text-lg font-semibold text-tabaco">{title}</legend>
      <div className="grid gap-4 sm:grid-cols-2">{children}</div>
    </fieldset>
  );
}
