"use client";

import { startTransition, useActionState, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { ActionState } from "@/actions/management";
import { FormMessage } from "@/components/ui/FormMessage";
import { useFeedback } from "./Feedback";

/**
 * Acción delicada en dos pasos: el botón solo abre la explicación; la acción se envía
 * con el segundo. El foco entra al panel, vuelve al botón al cancelar y va al resultado al terminar.
 * El éxito lo anuncia `FeedbackProvider`; aquí solo se muestran los rechazos.
 */
export function ConfirmAction({ action, fields, trigger, title, children, confirm, danger, checkLabel }: {
  action: (prev: ActionState, formData: FormData) => Promise<ActionState>;
  fields: Record<string, string>;
  trigger: string;
  title: string;
  children: ReactNode;
  confirm: string;
  danger?: boolean;
  /** Casilla obligatoria antes de poder confirmar. Se envía como `legalReviewed`. */
  checkLabel?: string;
}) {
  const id = useId();
  const notify = useFeedback();
  const [open, setOpen] = useState(false);
  const [checked, setChecked] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  const [state, run, pending] = useActionState<ActionState, FormData>(async (prev, formData) => {
    const result = await action(prev, formData);
    if (!result.ok) return result;
    startTransition(close);
    if (result.message) notify(result.message);
    return { ok: true, message: null };
  }, { ok: false, message: null });

  function close() {
    setOpen(false);
    setChecked(false);
  }

  // Con `action` React restablece el formulario al terminar: tras un rechazo se perderían la casilla y el motivo.
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const data = new FormData(event.currentTarget);
    startTransition(() => run(data));
  }

  useEffect(() => { if (open) titleRef.current?.focus(); }, [open]);
  useEffect(() => { if (state.message) resultRef.current?.focus(); }, [state]);

  return (
    <div className="space-y-3">
      {open ? (
        <form onSubmit={submit} role="group" aria-labelledby={`${id}-titulo`} className={`space-y-4 rounded-2xl border p-5 ${danger ? "border-rose-300 bg-rose-50" : "border-blue-200 bg-blue-50"}`}>
          {Object.entries(fields).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
          <h3 id={`${id}-titulo`} ref={titleRef} tabIndex={-1} className="text-lg font-bold text-slate-950 outline-none">{title}</h3>
          <div className="space-y-2 text-sm leading-6 text-slate-800">{children}</div>
          {checkLabel ? (
            <label className="flex min-h-11 items-start gap-3 rounded-xl border border-slate-300 bg-white p-3 text-sm font-semibold leading-6 text-slate-900">
              <input type="checkbox" name="legalReviewed" required checked={checked} onChange={(event) => setChecked(event.target.checked)} className="mt-0.5 h-5 w-5 shrink-0 accent-blue-700" />
              <span>{checkLabel}</span>
            </label>
          ) : null}
          <div className="flex flex-col gap-3 sm:flex-row">
            <button type="submit" disabled={pending || (checkLabel !== undefined && !checked)}
              className={`inline-flex min-h-12 items-center justify-center rounded-full px-6 text-sm font-bold text-white disabled:opacity-60 ${danger ? "bg-rose-800 hover:bg-rose-900" : "bg-[#2949da] hover:bg-[#1f3bc0]"}`}>
              {pending ? "Guardando…" : confirm}
            </button>
            <button type="button" disabled={pending} onClick={() => { close(); requestAnimationFrame(() => triggerRef.current?.focus()); }} className="workspace-action-secondary">Cancelar</button>
          </div>
        </form>
      ) : (
        <button ref={triggerRef} type="button" onClick={() => setOpen(true)} className="workspace-action-secondary w-full sm:w-auto">{trigger}</button>
      )}
      <div ref={resultRef} tabIndex={-1} className="outline-none"><FormMessage state={state} /></div>
    </div>
  );
}
