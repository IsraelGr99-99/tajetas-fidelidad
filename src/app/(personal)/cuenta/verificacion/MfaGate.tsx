"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { MfaChallenge, MfaSetup, needsSecondFactor } from "@/components/staff/Mfa";

/**
 * Sin factor: inscribir (al confirmar, Supabase ya deja la sesión en aal2).
 * Con factor: pedir el código. Después vuelve a la página que se quería abrir.
 */
export function MfaGate({ enrolled, next }: { enrolled: boolean; next: string }) {
  const router = useRouter();
  const [step, setStep] = useState<"enroll" | "challenge">(enrolled ? "challenge" : "enroll");

  function done() {
    router.replace(next);
    router.refresh();
  }

  if (step === "enroll") {
    return (
      <MfaSetup
        onEnabled={() => {
          // Si por alguna razón la sesión siguiera en aal1, pedir el código.
          void needsSecondFactor()
            .catch(() => true)
            .then((pending) => (pending ? setStep("challenge") : done()));
        }}
      />
    );
  }
  return (
    <div className="rounded-3xl bg-papel p-6">
      <MfaChallenge onDone={done} />
    </div>
  );
}
