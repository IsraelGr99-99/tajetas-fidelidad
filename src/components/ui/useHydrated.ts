"use client";

import { useSyncExternalStore } from "react";

const subscribe = () => () => {};

/**
 * `false` en el HTML del servidor y durante la hidratación; `true` cuando React ya
 * controla la página. Los formularios de acceso deshabilitan su botón hasta entonces:
 * un envío antes de hidratar lo haría el navegador con GET y dejaría el correo (o la
 * contraseña) en la URL, sin pasar por la validación ni por Supabase Auth.
 */
export function useHydrated(): boolean {
  return useSyncExternalStore(subscribe, () => true, () => false);
}
