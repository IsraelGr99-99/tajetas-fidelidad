"use client";

import { useId, useRef, useState } from "react";
import { invitationMessage } from "@/domain/staff/invitation";
import { inputClass, labelClass, secondaryButtonClass } from "@/components/ui/form";

/** Mensaje para que el dueño avise a quien invitó (QA-08): la aplicación todavía no envía ese correo. */
export function InvitationMessage({ name, email, businessName, loginUrl }: { name: string; email: string; businessName: string; loginUrl: string }) {
  const id = useId();
  const box = useRef<HTMLTextAreaElement>(null);
  const [status, setStatus] = useState("");

  async function copy() {
    try {
      await navigator.clipboard.writeText(box.current?.value ?? "");
      setStatus("Mensaje copiado. Pégalo en WhatsApp, SMS o correo.");
    } catch {
      box.current?.focus();
      box.current?.select();
      setStatus("No se pudo copiar solo. El texto quedó seleccionado: cópialo tú.");
    }
  }

  return (
    <div className="mt-4 min-w-0 rounded-2xl border border-blue-200 bg-blue-50 p-4">
      <label htmlFor={id} className={labelClass}>Mensaje para {name}</label>
      <textarea ref={box} id={id} readOnly rows={11} value={invitationMessage({ name, email, businessName, loginUrl })} className={`${inputClass} py-2 text-sm leading-6`} />
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button type="button" onClick={copy} className={secondaryButtonClass}>Copiar mensaje</button>
        <p role="status" className="text-sm text-slate-700">{status}</p>
      </div>
    </div>
  );
}
