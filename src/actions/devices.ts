"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionState } from "@/actions/management";
import { CODE_ERRORS, sixDigits, verifyAnyDevice } from "@/domain/auth/devices";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const fail = (message: string): ActionState => ({ ok: false, message });

/**
 * Quita un dispositivo de la propia cuenta. Exige sesión aal2 y un código del dispositivo que se conserva: así se
 * comprueba que funciona antes de borrar el otro, y nunca se quita el último.
 */
export async function removeDeviceAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const id = z.uuid().safeParse(formData.get("deviceId"));
  if (!id.success) return fail("Solicitud inválida. Actualiza la página.");
  const code = sixDigits(formData.get("code"));
  if (!code) return fail("Escribe los 6 dígitos que muestra el dispositivo que conservas.");
  const supabase = await createSupabaseServerClient();
  if (!supabase) return fail("El servicio no está configurado.");
  const { data: level } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (level?.currentLevel !== "aal2") return fail("Confirma primero tu verificación en dos pasos.");

  const { data: factors, error } = await supabase.auth.mfa.listFactors();
  if (error) return fail(CODE_ERRORS.unavailable);
  if (!factors.totp.some((factor) => factor.id === id.data)) return fail("Ese dispositivo ya no está en tu cuenta. Actualiza la página.");
  if (factors.totp.length < 2) return fail("Es tu único dispositivo y tu cuenta necesita uno. Agrega otro antes de quitarlo.");

  const verified = await verifyAnyDevice(supabase, code, id.data);
  if (verified !== "ok") return fail(CODE_ERRORS[verified]);
  const { error: removeError } = await supabase.auth.mfa.unenroll({ factorId: id.data });
  if (removeError) return fail("No se pudo quitar. Actualiza la página e intenta de nuevo.");
  // El teléfono perdido pudo quedar con una sesión confirmada por el otro dispositivo (p. ej. si desde él se registró el
  // respaldo): Auth solo degrada las del factor borrado, así que se cierran todas menos esta.
  const { error: sessionsError } = await supabase.auth.signOut({ scope: "others" });
  revalidatePath("/cuenta");
  return { ok: true, message: sessionsError
    ? "Dispositivo quitado, pero no pudimos cerrar tus otras sesiones. Ciérralas en esos equipos; si los perdiste, escríbenos."
    : "Dispositivo quitado. Cerramos tus sesiones en los demás equipos." };
}
