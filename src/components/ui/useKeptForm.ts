"use client";

import { startTransition, useEffect, useRef, type FormEvent } from "react";

/**
 * Envía el formulario a su acción sin perder lo escrito (QA-10). Con solo `action`, React limpia el
 * formulario al terminar, también cuando hubo un error. Aquí todo queda como la persona lo dejó,
 * casillas de consentimiento incluidas; si salió bien se vacían los campos de `clearOnOk` (separados por espacios).
 * `action` se conserva para el envío antes de que React controle la página.
 */
export function useKeptForm(state: { ok?: boolean }, action: (data: FormData) => void, clearOnOk = "") {
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (!state.ok) return;
    for (const name of clearOnOk.split(" ").filter(Boolean)) {
      const field = ref.current?.elements.namedItem(name);
      if (field && "value" in field) field.value = "";
    }
  }, [state, clearOnOk]);
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    if (submitter instanceof HTMLButtonElement && submitter.name) data.append(submitter.name, submitter.value);
    startTransition(() => action(data));
  }
  return { ref, action, onSubmit };
}
