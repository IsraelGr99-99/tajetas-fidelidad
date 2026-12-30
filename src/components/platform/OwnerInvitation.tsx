"use client";

import { useActionState, useState } from "react";
import type { ActionState } from "@/actions/management";
import { reissueOwnerInvitationAction, revokeOwnerInvitationAction } from "@/actions/platform";
import { FormMessage } from "@/components/ui/FormMessage";
import { ConfirmAction } from "./ConfirmAction";
import { useFeedback } from "./Feedback";
import { Field } from "./Field";

type Invitation = { email: string; displayName: string; sentOn: string; message: string };

/** Invitación de la persona dueña mientras el negocio no tiene ninguna. */
export function OwnerInvitation({ businessId, businessName, invitation }: { businessId: string; businessName: string; invitation: Invitation | null }) {
  const notify = useFeedback();
  const [state, action, pending] = useActionState<ActionState, FormData>(async (prev, formData) => {
    const result = await reissueOwnerInvitationAction(prev, formData);
    if (!result.ok) return result;
    if (result.message) notify(result.message);
    return { ok: true, message: null };
  }, { ok: false, message: null });
  const [name, setName] = useState(invitation?.displayName ?? "");
  const [email, setEmail] = useState(invitation?.email ?? "");
  const [copied, setCopied] = useState<"idle" | "ok" | "error">("idle");

  async function copy() {
    if (!invitation) return;
    try {
      await navigator.clipboard.writeText(invitation.message);
      setCopied("ok");
    } catch {
      setCopied("error");
    }
  }

  return (
    <div className="space-y-6">
      {invitation ? (
        <div className="space-y-4">
          <p className="break-words leading-7 text-slate-700">
            Invitación pendiente para <strong className="text-slate-950">{invitation.displayName}</strong> ({invitation.email}), desde el {invitation.sentOn}.
            Loyalty no manda este aviso por ti: envíale el mensaje por correo o WhatsApp.
          </p>
          <details className="rounded-2xl border border-slate-200 bg-white">
            <summary className="flex min-h-12 items-center px-4 text-sm font-bold text-slate-900">Ver el mensaje</summary>
            <p className="whitespace-pre-line break-words border-t border-slate-200 p-4 text-sm leading-6 text-slate-700">{invitation.message}</p>
          </details>
          <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
            <button type="button" onClick={copy} className="workspace-action">Copiar mensaje</button>
            <a href={`mailto:${encodeURIComponent(invitation.email)}?subject=${encodeURIComponent(`Tu acceso a ${businessName} en Loyalty`)}&body=${encodeURIComponent(invitation.message)}`} className="workspace-action-secondary">Abrir en mi correo</a>
          </div>
          <p role="status" className="text-sm text-slate-700">{copied === "ok" ? "Mensaje copiado." : copied === "error" ? "El navegador no permitió copiar. Abre «Ver el mensaje» y cópialo a mano." : ""}</p>
        </div>
      ) : <p className="leading-7 text-slate-700">No hay ninguna invitación vigente. Crea una para que la persona dueña pueda entrar.</p>}

      <form action={action} noValidate className="space-y-4 border-t border-slate-200 pt-6">
        <h3 className="text-lg font-bold text-slate-950">{invitation ? "Volver a invitar o corregir el correo" : "Invitar a la persona dueña"}</h3>
        {invitation ? <p className="text-sm leading-6 text-slate-600">La invitación anterior deja de servir y se crea una nueva.</p> : null}
        <input type="hidden" name="businessId" value={businessId} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="ownerName" name="ownerName" label="Nombre" required maxLength={80} autoComplete="off" value={name} onChange={(event) => setName(event.target.value)} error={state.fieldErrors?.ownerName} />
          <Field id="ownerEmail" name="ownerEmail" label="Correo" type="email" required maxLength={254} autoComplete="off" value={email} onChange={(event) => setEmail(event.target.value)} error={state.fieldErrors?.ownerEmail} />
        </div>
        <FormMessage state={state} />
        <button type="submit" disabled={pending} className="workspace-action-secondary w-full sm:w-auto">{pending ? "Guardando…" : invitation ? "Crear invitación nueva" : "Crear invitación"}</button>
      </form>

      {invitation ? (
        <ConfirmAction action={revokeOwnerInvitationAction} fields={{ businessId }} trigger="Revocar invitación" title="¿Revocar la invitación?" confirm="Sí, revocar" danger>
          <p>{invitation.email} ya no podrá entrar como dueño de {businessName}. Puedes crear otra invitación después.</p>
        </ConfirmAction>
      ) : null}
    </div>
  );
}
