"use client";

import type { ChangeEvent, ReactNode } from "react";

export type ImageState = "saved" | "new" | "removing" | "none";

/** Un control de imagen: muestra cómo quedará, deja elegir, quitar y arrepentirse. Nada cambia hasta «Guardar diseño». */
export function ImageField({ name, title, hint, empty, state, preview, preparing, error, notes = [], disabled, onChoose, onRemove, onUndo, children }: {
  name: string; title: string; hint: string;
  /** Qué se verá si se deja sin imagen. */
  empty: string;
  state: ImageState;
  /** La imagen dentro del marco con su proporción final. */
  preview: ReactNode;
  preparing: boolean; error: string | null; notes?: string[]; disabled: boolean;
  onChoose: (event: ChangeEvent<HTMLInputElement>) => void; onRemove: () => void; onUndo: () => void;
  children?: ReactNode;
}) {
  const shown = state === "saved" || state === "new";
  const what = title.toLowerCase();
  return (
    <div role="group" aria-labelledby={`${name}-titulo`} className="scroll-mt-[26rem] border-t border-slate-200 pt-5 xl:scroll-mt-40">
      <h4 id={`${name}-titulo`} className="font-semibold text-slate-950">{title}</h4>
      <p id={`${name}-ayuda`} className="mt-1 text-sm leading-6 text-slate-600">{hint}</p>
      {shown ? <div className="mt-3">{preview}</div> : null}
      {children}
      <div id={`${name}-estado`} aria-live="polite" className="mt-3 grid gap-2 text-sm leading-6 empty:hidden">
        {preparing ? <p className="text-slate-700">Preparando tu imagen…</p>
          : error ? <p className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-rose-900">{error}</p>
          : state === "new" ? <p className="text-slate-700">Así quedará. Falta tocar «Guardar diseño».</p>
          : state === "removing" ? <p className="text-slate-700">Se quitará al tocar «Guardar diseño». {empty}</p>
          : state === "none" ? <p className="text-slate-700">{empty}</p> : null}
        {!preparing && !error ? notes.map((note) => <p key={note} className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-amber-950">{note}</p>) : null}
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <label className="workspace-action-secondary relative cursor-pointer has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50 has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-blue-600">
          {shown ? "Cambiar" : "Elegir imagen"}<span className="sr-only"> · {what}</span>
          <input name={name} type="file" accept="image/jpeg,image/png,image/webp" disabled={disabled} onChange={onChoose} aria-invalid={error ? true : undefined} aria-describedby={`${name}-ayuda ${name}-estado`} className="absolute inset-0 h-full w-full cursor-pointer text-[0px] opacity-0" />
        </label>
        {state === "new" || state === "removing" ? <button type="button" onClick={onUndo} disabled={disabled} className="workspace-action-secondary">Deshacer<span className="sr-only"> el cambio de {what}</span></button> : null}
        {state === "saved" ? <button type="button" onClick={onRemove} disabled={disabled} className="workspace-action-secondary">Quitar<span className="sr-only"> {what}</span></button> : null}
      </div>
    </div>
  );
}
