import type { ReactNode } from "react";

export function Notice({ tone, title, children }: { tone: "error" | "success" | "info"; title: string; children?: ReactNode }) {
  const styles = {
    error: "border-alerta/30 bg-alerta/5 text-alerta",
    success: "border-exito/30 bg-exito/5 text-exito",
    info: "border-tabaco/20 bg-papel text-tabaco",
  }[tone];
  return (
    <div role={tone === "error" ? "alert" : "status"} className={`rounded-2xl border px-5 py-4 ${styles}`}>
      <p className="font-semibold">{title}</p>
      {children ? <div className="mt-1 text-sm leading-6">{children}</div> : null}
    </div>
  );
}

/** Llave de idempotencia por operación: se crea al confirmar y se reutiliza en reintentos. */
export function newIdempotencyKey(prefix: string) {
  return `${prefix}-${crypto.randomUUID()}`;
}
