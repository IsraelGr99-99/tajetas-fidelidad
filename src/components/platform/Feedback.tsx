"use client";

import { createContext, startTransition, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";

const FeedbackContext = createContext<(message: string) => void>(() => {});
export const useFeedback = () => useContext(FeedbackContext);

/**
 * Resultado de una acción del panel. Vive fuera de las secciones porque, al terminar, la
 * sección cambia de estado (p. ej. de «Abrir» a «Cerrar») y se llevaría el mensaje y el foco.
 */
export function FeedbackProvider({ children }: { children: ReactNode }) {
  const [feedback, setFeedback] = useState<{ message: string } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  // En transición: el aviso aparece junto con los datos nuevos, no antes de que la sección se redibuje.
  const notify = useCallback((message: string) => startTransition(() => setFeedback({ message })), []);
  useEffect(() => { if (feedback) box.current?.focus(); }, [feedback]);
  return (
    <FeedbackContext value={notify}>
      {children}
      <div role="status">
        {feedback ? (
          <div ref={box} tabIndex={-1} className="fixed inset-x-4 bottom-4 z-40 mx-auto flex max-w-xl items-center justify-between gap-4 rounded-2xl border border-emerald-300 bg-emerald-50 py-2 pl-5 pr-2 text-emerald-950 shadow-xl print:hidden">
            <p className="py-1 text-sm font-semibold leading-6">{feedback.message}</p>
            <button type="button" onClick={() => setFeedback(null)} className="min-h-11 shrink-0 rounded-full px-4 text-sm font-bold underline underline-offset-4">Cerrar</button>
          </div>
        ) : null}
      </div>
    </FeedbackContext>
  );
}
