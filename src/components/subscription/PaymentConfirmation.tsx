"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { refreshBillingAction } from "@/actions/billing";
import { BILLING_PATH, remoteExplanation, type BillingStatus } from "@/domain/billing/status";

type Phase = { kind: "checking" } | { kind: "done"; status: Pick<BillingStatus, "remote_status" | "first_charge_at"> } | { kind: "waiting"; reason: string | null };
/** Unos 45 segundos en total. Después hay un final claro y un botón, no una espera sin fin. */
const WAITS = [0, 1500, 2500, 4000, 6000, 8000, 10_000, 12_000];

export function PaymentConfirmation({ businessName }: { businessName: string }) {
  const [phase, setPhase] = useState<Phase>({ kind: "checking" });
  const [round, setRound] = useState(0);
  const title = useRef<HTMLHeadingElement>(null);
  const router = useRouter();

  useEffect(() => {
    let stop = false;
    const check = async () => {
      let reason: string | null = null;
      for (const wait of WAITS) {
        await new Promise((resolve) => setTimeout(resolve, wait));
        if (stop) return;
        const result = await refreshBillingAction().catch(() => ({ ok: false as const, message: "No hay conexión." }));
        if (stop) return;
        reason = result.ok ? null : result.message;
        if (result.ok && (result.status.remote_status === "active" || result.status.remote_status === "trialing")) {
          setPhase({ kind: "done", status: result.status });
          router.refresh();
          return;
        }
      }
      setPhase({ kind: "waiting", reason });
    };
    void check();
    return () => { stop = true; };
  }, [router, round]);
  useEffect(() => { if (phase.kind !== "checking") title.current?.focus(); }, [phase.kind]);

  const back = <Link href={BILLING_PATH} className={phase.kind === "done" ? "workspace-action" : "workspace-action-secondary"}>Ver mi suscripción</Link>;
  return (
    <section aria-labelledby="confirmacion" className="workspace-card mx-auto max-w-2xl p-6 sm:p-8">
      <h1 id="confirmacion" ref={title} tabIndex={-1} className="text-3xl text-tabaco outline-none">
        {phase.kind === "checking" ? "Estamos confirmando tu pago" : phase.kind === "done" ? "Listo, tu suscripción está contratada" : "Todavía no vemos tu pago"}
      </h1>
      <div role="status" className="mt-4 space-y-3 leading-7 text-slate-700">
        {phase.kind === "checking" ? <p>Le preguntamos a Stripe por <strong className="break-words">{businessName}</strong>. Suele tardar unos segundos; no cierres ni vuelvas a pagar.</p>
          : phase.kind === "done" ? <p>{remoteExplanation(phase.status)}</p>
          : <>
            {phase.reason ? <p>{phase.reason}</p> : null}
            <p>Si terminaste el pago en Stripe, no lo repitas: tu suscripción se activará sola en cuanto se confirme, aunque cierres esta página.</p>
            <p>Si saliste antes de terminar, no se te cobró nada y puedes empezar de nuevo desde Suscripción.</p>
          </>}
      </div>
      {phase.kind === "checking" ? null : (
        <div className="mt-6 flex flex-col gap-3 sm:flex-row">
          {phase.kind === "waiting" ? <button type="button" className="workspace-action" onClick={() => { setPhase({ kind: "checking" }); setRound((n) => n + 1); }}>Volver a revisar</button> : null}
          {back}
        </div>
      )}
      <noscript><p className="mt-4">Tu navegador no ejecuta JavaScript. <a href={BILLING_PATH} className="font-semibold underline">Abre Suscripción</a> en un minuto para ver el resultado.</p></noscript>
    </section>
  );
}
