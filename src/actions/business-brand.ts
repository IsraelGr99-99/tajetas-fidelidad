"use server";

import { revalidatePath } from "next/cache";
import { businessBrandSchema, businessPrivacySchema } from "@/domain/customer/business-profile";
import { rpcErrorMessage } from "@/domain/loyalty/messages";
import { customerPaths } from "@/domain/customer/business-route";
import { getStaffSession } from "@/lib/staff/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { refreshWalletDesignAfterResponse } from "@/lib/wallet/sync";

export type BrandState = { ok: boolean; message: string };

const KEEP_PRIVACY = "Mientras el registro de clientes esté abierto no puedes dejar vacíos el responsable, el domicilio ni el correo de privacidad.";

/** Guarda nombre, textos y datos de privacidad. La RPC vuelve a validar rol, segundo factor y límites. */
export async function saveBusinessBrand(_previous: BrandState, formData: FormData): Promise<BrandState> {
  const session = await getStaffSession();
  if (session.status !== "staff" || !["owner", "admin"].includes(session.membership.role)) {
    return { ok: false, message: "Solo el propietario o administrador puede cambiar la marca." };
  }
  const read = (key: string) => String(formData.get(key) ?? "");
  const parsed = businessBrandSchema.safeParse({
    name: read("name"), headline: read("headline"), description: read("description"), cta: read("cta"), terms: read("terms"),
    privacyResponsible: read("privacyResponsible"), privacyAddress: read("privacyAddress"), privacyEmail: read("privacyEmail"),
  });
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Revisa los datos." };

  const supabase = await createSupabaseServerClient();
  if (!supabase) return { ok: false, message: "El servicio no está disponible en este momento. Inténtalo más tarde." };
  const b = parsed.data;
  const { data, error } = await supabase.rpc("set_business_brand", {
    p_business_id: session.membership.business_id, p_name: b.name, p_headline: b.headline, p_description: b.description, p_cta: b.cta, p_terms: b.terms,
    p_privacy_responsible: b.privacyResponsible, p_privacy_address: b.privacyAddress, p_privacy_email: b.privacyEmail,
  });
  if (!error && data?.code === "forbidden") return { ok: false, message: "Completa tu verificación en dos pasos para cambiar la marca." };
  if (!error && data?.code === "subscription_required") return { ok: false, message: rpcErrorMessage(data.code, session.membership.role) };
  if (!error && data?.code === "privacy_incomplete") return { ok: false, message: KEEP_PRIVACY };
  if (!error && data?.code === "invalid_request") return { ok: false, message: "No se pudo guardar uno de los textos. Revisa que ninguno tenga los signos < o > y que el correo esté completo." };
  if (error || !data?.ok) return { ok: false, message: "No se pudo guardar. Revisa tu internet e inténtalo de nuevo; si sigue igual, escríbenos." };
  revalidatePath("/negocio", "layout");
  revalidatePath(customerPaths(session.membership.business_slug).home, "layout");
  refreshWalletDesignAfterResponse(session.membership.business_id);
  const joined = /\S\s*\n\s*\S/.test(read("description"));
  return { ok: true, message: `Cambios guardados. Ya se ven en tu página pública.${joined ? " La descripción quedó en un solo párrafo." : ""}` };
}

/** Solo los datos del responsable. El dueño puede corregirlos siempre, también en solo canje o cerrado (ADR-044). */
export async function saveBusinessPrivacy(_previous: BrandState, formData: FormData): Promise<BrandState> {
  const session = await getStaffSession();
  if (session.status !== "staff" || session.membership.role !== "owner") return { ok: false, message: "Solo el propietario puede cambiar los datos de privacidad." };
  const parsed = businessPrivacySchema.safeParse(Object.fromEntries(["privacyResponsible", "privacyAddress", "privacyEmail"].map((key) => [key, String(formData.get(key) ?? "")])));
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Revisa los datos." };
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { ok: false, message: "El servicio no está disponible en este momento. Inténtalo más tarde." };
  const { data, error } = await supabase.rpc("set_business_privacy", {
    p_business_id: session.membership.business_id, p_responsible: parsed.data.privacyResponsible, p_address: parsed.data.privacyAddress, p_email: parsed.data.privacyEmail,
  });
  if (error) return { ok: false, message: "No se pudo guardar. Inténtalo de nuevo." };
  if (data?.code === "privacy_incomplete") return { ok: false, message: KEEP_PRIVACY };
  if (!data?.ok) return { ok: false, message: data?.code === "forbidden" ? "Completa tu verificación en dos pasos para cambiar estos datos." : rpcErrorMessage(data?.code, session.membership.role) };
  revalidatePath("/negocio", "layout");
  revalidatePath(customerPaths(session.membership.business_slug).home, "layout");
  return { ok: true, message: "Datos guardados. Tu aviso de privacidad ya los muestra." };
}
