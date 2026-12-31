"use client";

import { useId, useState } from "react";
import { hintClass, inputClass, labelClass } from "@/components/ui/form";

/** Motivo obligatorio dentro de `ConfirmAction`. Controlado: si la base rechaza el cambio, no se pierde lo escrito. */
export function ReasonField({ hint, days }: { hint: string; days?: boolean }) {
  const id = useId();
  const [reason, setReason] = useState("");
  const [count, setCount] = useState("7");
  return (
    <div className="space-y-4 pt-2">
      {days ? <div>
        <label htmlFor={`${id}-dias`} className={labelClass}>Días que se agregan</label>
        <input id={`${id}-dias`} name="days" type="number" inputMode="numeric" min={1} max={90} required value={count} onChange={(event) => setCount(event.target.value)} className={`${inputClass} max-w-32`} />
      </div> : null}
      <div>
        <label htmlFor={`${id}-motivo`} className={labelClass}>Motivo</label>
        <textarea id={`${id}-motivo`} name="reason" rows={2} minLength={5} maxLength={300} required aria-describedby={`${id}-ayuda`} value={reason} onChange={(event) => setReason(event.target.value)} className={`${inputClass} py-2.5`} />
        <p id={`${id}-ayuda`} className={hintClass}>{hint}</p>
      </div>
    </div>
  );
}
