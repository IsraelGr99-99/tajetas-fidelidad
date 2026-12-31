"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { customerPaths } from "@/domain/customer/business-route";
import { birthdayConsentText } from "@/domain/customer/birthday";
import { useKeptForm } from "@/components/ui/useKeptForm";
import { type BirthdayPreferenceState, updateBirthdayOfferAction } from "@/app/tarjeta/actions";

export function BirthdayOfferPreferences({ optedIn, needsRenewal = false, month, day, businessSlug }: { optedIn: boolean; /** Aceptó un texto anterior: nadie ve su aviso hasta que acepte este. */ needsRenewal?: boolean; month: number | null; day: number | null; businessSlug: string }) {
  const [state, action, pending] = useActionState<BirthdayPreferenceState, FormData>(updateBirthdayOfferAction.bind(null, businessSlug), { error: null, success: null });
  const form = useKeptForm({}, action);
  const [enabled, setEnabled] = useState(optedIn && !needsRenewal);
  return <section aria-labelledby="cumpleanos-title" className="rounded-[2rem] bg-papel p-6 text-tabaco">
    <h2 id="cumpleanos-title" className="text-2xl">Preferencia de cumpleaños</h2>
    <p className="mt-2 text-sm leading-6 text-tabaco/75">Opcional. Solo guardamos el día y el mes, nunca el año. No enviamos mensajes ni aplicamos descuentos automáticos.</p>
    {needsRenewal ? <p role="note" className="mt-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm leading-6 text-amber-950"><strong>Cambió lo que autorizas.</strong> Ahora el negocio verá que cumples años en el mes. Mientras no lo aceptes, no lo ve. Si guardas sin marcar la casilla, borramos tu fecha.</p> : null}
    <form {...form} className="mt-4 space-y-4">
      <label className="flex items-start gap-3 text-sm"><input type="checkbox" name="birthdayOffer" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} disabled={pending} className="mt-1 h-5 w-5 shrink-0 accent-tabaco" />
        <span>{birthdayConsentText("este negocio")} Puedo retirarlo cuando quiera. <Link href={customerPaths(businessSlug).privacy} className="font-semibold underline underline-offset-4">Leer el aviso de privacidad</Link>.</span></label>
      {enabled && <div className="flex flex-wrap gap-3 text-sm">
        <label className="grid gap-1">Mes<input type="number" name="birthMonth" min={1} max={12} defaultValue={month ?? ""} required disabled={pending} className="min-h-11 w-24 rounded-xl border border-tabaco/25 px-3" /></label>
        <label className="grid gap-1">Día<input type="number" name="birthDay" min={1} max={31} defaultValue={day ?? ""} required disabled={pending} className="min-h-11 w-24 rounded-xl border border-tabaco/25 px-3" /></label>
      </div>}
      <p aria-live="polite" className={`text-sm ${state.error ? "text-alerta" : "text-exito"}`}>{state.error ?? state.success}</p>
      <button type="submit" disabled={pending} className="btn btn-oscuro disabled:opacity-70">{pending ? "Guardando…" : enabled ? "Guardar preferencia" : optedIn ? "Retirar consentimiento y borrar fecha" : "Guardar preferencia"}</button>
    </form>
  </section>;
}
