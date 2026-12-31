"use client";

import { useEffect, useState } from "react";
import { OTP_MINUTES, RESEND_SECONDS } from "@/domain/customer/contact";

/** Segundos que faltan para poder pedir otro código. `start` se llama tras cada envío. */
export function useCooldown() {
  const [left, setLeft] = useState(0);
  useEffect(() => {
    if (left <= 0) return;
    const timer = setTimeout(() => setLeft((s) => s - 1), 1000);
    return () => clearTimeout(timer);
  }, [left]);
  return { left, start: () => setLeft(RESEND_SECONDS) };
}

/** El texto cambia cada segundo: no lleva `aria-live` para no interrumpir al lector de pantalla. */
export function ResendButton({ left, busy, onClick }: { left: number; busy: boolean; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} disabled={busy || left > 0}
      className="inline-flex min-h-11 items-center rounded-xl px-1 text-left text-sm font-semibold text-blue-700 underline underline-offset-4 disabled:cursor-default disabled:text-slate-600 disabled:no-underline">
      {left > 0 ? `Podrás reenviar el código en ${left} s` : "Reenviar código"}
    </button>
  );
}

export const OTP_LIFETIME = `El código dura ${OTP_MINUTES} minutos.`;
