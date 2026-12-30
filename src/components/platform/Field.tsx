import type { ComponentProps } from "react";
import { errorTextClass, hintClass, inputClass, labelClass } from "@/components/ui/form";

/** Campo con etiqueta, ayuda y error enlazados para lectores de pantalla. */
export function Field({ id, label, hint, error, ...input }: { id: string; label: string; hint?: string; error?: string } & ComponentProps<"input">) {
  const describedBy = [error ? `${id}-error` : null, hint ? `${id}-ayuda` : null].filter(Boolean).join(" ") || undefined;
  return (
    <div className="min-w-0">
      <label htmlFor={id} className={labelClass}>{label}</label>
      <input id={id} aria-describedby={describedBy} aria-invalid={error ? true : undefined} {...input} className={inputClass} />
      {error ? <p id={`${id}-error`} className={errorTextClass}>{error}</p> : null}
      {hint ? <p id={`${id}-ayuda`} className={`${hintClass} [overflow-wrap:anywhere]`}>{hint}</p> : null}
    </div>
  );
}
