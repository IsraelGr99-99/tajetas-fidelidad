import { resetSecondFactorAction } from "@/actions/platform";
import type { BusinessAccessPerson } from "@/domain/platform/business";
import { accessResetNote } from "@/domain/platform/business";
import { formatDateTime } from "@/lib/format";
import { ConfirmAction } from "./ConfirmAction";
import { ReasonField } from "./ReasonField";

const BLOCKED = {
  self: "Es tu propia cuenta: administra tus dispositivos en «Mi acceso».",
  platform_admin: "Administra la plataforma: su acceso no se recupera desde aquí (docs/seguridad.md).",
};

/** Personas dueñas y administradoras de un negocio, y cómo ayudar a quien perdió su teléfono (ADR-045). */
export function AccessRecovery({ businessId, people }: { businessId: string; people: BusinessAccessPerson[] }) {
  if (!people.length) return <p className="leading-7 text-slate-700">Todavía no hay personas dueñas ni administradoras con acceso.</p>;
  return (
    <ul className="space-y-6">
      {people.map((person) => {
        const note = person.last_reset ? accessResetNote(person.last_reset.status) : null;
        return <li key={person.staff_member_id} className="space-y-3 border-b border-slate-200 pb-6 last:border-0 last:pb-0">
          <div>
            <p className="break-words font-bold text-slate-950">{person.display_name}</p>
            <p className="break-words text-sm leading-6 text-slate-700 [overflow-wrap:anywhere]">{person.role === "owner" ? "Propietario" : "Administración"} · {person.email}</p>
            <p className="text-sm leading-6 text-slate-700">{person.devices === 0 ? "Sin segundo paso: lo inscribe al entrar." : person.devices === 1 ? "1 dispositivo registrado." : `${person.devices} dispositivos registrados.`}</p>
          </div>
          {note && person.last_reset ? <p className={`rounded-xl border px-4 py-3 text-sm leading-6 ${note.pending ? "border-amber-300 bg-amber-50 text-amber-950" : "border-slate-200 bg-slate-50 text-slate-700"}`}>{note.text} ({formatDateTime(person.last_reset.at)})</p> : null}
          {person.blocked ? <p className="text-sm leading-6 text-slate-700">{BLOCKED[person.blocked]}</p>
            : person.devices === 0 && !note?.pending ? null
            : <ConfirmAction key={person.last_reset?.at ?? "nunca"} action={resetSecondFactorAction} fields={{ businessId, staffMemberId: person.staff_member_id }} danger
              trigger={note?.pending ? "Repetir la recuperación" : "Perdió su teléfono"} title={`¿Quitar el segundo paso de ${person.display_name}?`} confirm="Sí, quitar segundo paso"
              checkLabel="Comprobé su identidad: le llamé a un número que ya conocíamos y confirmó datos que solo su negocio sabe.">
              <p>Se quitan todos sus dispositivos, se cierran todas sus sesiones y su contraseña deja de servir. Después entra con el código que llega a <strong className="[overflow-wrap:anywhere]">{person.email}</strong> e inscribe su app otra vez.</p>
              <p>Desde ese momento, quien controle ese correo puede entrar. No lo hagas si la solicitud llegó solo por correo, si hay prisa o si algo no cuadra. Nunca le pidas contraseñas ni códigos.</p>
              {person.other_businesses.length ? <p role="note" className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 font-semibold text-amber-950">También tiene acceso a: {person.other_businesses.join(", ")}. El cambio afecta su entrada a todos.</p> : null}
              <ReasonField hint="Queda en la bitácora de la plataforma; el negocio no lo ve. No escribas datos personales." />
            </ConfirmAction>}
        </li>;
      })}
    </ul>
  );
}
