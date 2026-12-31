"use client";

import { startTransition, useActionState, type FormEvent, type ReactNode } from "react";
import type { ActionState } from "@/actions/management";
import { FormMessage } from "@/components/ui/FormMessage";
import { useFeedback } from "./Feedback";

/** Acción sin riesgo, de un solo paso. El éxito lo anuncia `FeedbackProvider`; el rechazo se queda junto al botón. */
export function ActionButton({ action, fields, children, pendingLabel }: {
  action: (prev: ActionState, formData: FormData) => Promise<ActionState>; fields: Record<string, string>; children: ReactNode; pendingLabel: string;
}) {
  const notify = useFeedback();
  const [state, run, pending] = useActionState<ActionState, FormData>(async (prev, formData) => {
    const result = await action(prev, formData);
    if (!result.ok) return result;
    if (result.message) notify(result.message);
    return { ok: true, message: null };
  }, { ok: false, message: null });
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    if (!pending) startTransition(() => run(data));
  };
  return (
    <form onSubmit={submit} className="mt-3 space-y-3">
      {Object.entries(fields).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
      <button type="submit" disabled={pending} className="workspace-action-secondary w-full sm:w-auto">{pending ? pendingLabel : children}</button>
      <FormMessage state={state} />
    </form>
  );
}
