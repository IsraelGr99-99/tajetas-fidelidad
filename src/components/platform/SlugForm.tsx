"use client";

import { useState } from "react";
import { changeSlugAction } from "@/actions/platform";
import { isValidBusinessSlug } from "@/domain/customer/business-route";
import { ConfirmAction } from "./ConfirmAction";
import { Field } from "./Field";

/** Cambio de enlace. Solo se muestra si el negocio no tiene tarjetas; la base lo comprueba otra vez. */
export function SlugForm({ businessId, current, publicPrefix }: { businessId: string; current: string; publicPrefix: string }) {
  const [value, setValue] = useState(current);
  const slug = value.trim();
  const valid = isValidBusinessSlug(slug);
  return (
    <div className="space-y-4">
      <Field id="slug" label="Enlace" maxLength={60} autoComplete="off" autoCapitalize="none" spellCheck={false} value={value} onChange={(event) => setValue(event.target.value)}
        hint={`Quedará así: ${publicPrefix}${valid ? slug : "…"}`} error={valid ? undefined : "Usa minúsculas, números y guiones, por ejemplo heladeria-sol."} />
      {valid && slug !== current ? (
        <ConfirmAction key={slug} action={changeSlugAction} fields={{ businessId, slug }} trigger="Cambiar enlace" title="¿Cambiar el enlace del negocio?" confirm="Sí, cambiar" danger>
          <p className="break-all">De <strong>{current}</strong> a <strong>{slug}</strong>.</p>
          <p>El enlace anterior y sus códigos QR dejarán de funcionar. Si ya imprimiste alguno, habrá que reemplazarlo.</p>
        </ConfirmAction>
      ) : <p className="text-sm text-slate-600">Escribe un enlace distinto para poder cambiarlo.</p>}
    </div>
  );
}
