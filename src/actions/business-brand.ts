"use server";

import { revalidatePath } from "next/cache";
import { businessBrandSchema } from "@/domain/customer/business-profile";
import { rpcErrorMessage } from "@/domain/loyalty/messages";
import { customerPaths } from "@/domain/customer/business-route";
import { getStaffSession } from "@/lib/staff/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type BrandState = { ok: boolean; message: string };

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
  if (!supabase) return { ok: false, message: "No hay conexión con la base de datos." };
  const b = parsed.data;
  const { data, error } = await supabase.rpc("set_business_brand", {
    p_business_id: session.membership.business_id, p_name: b.name, p_headline: b.headline, p_description: b.description, p_cta: b.cta, p_terms: b.terms,
    p_privacy_responsible: b.privacyResponsible, p_privacy_address: b.privacyAddress, p_privacy_email: b.privacyEmail,
  });
  if (!error && data?.code === "forbidden") return { ok: false, message: "Completa tu verificación en dos pasos para cambiar la marca." };
  if (!error && data?.code === "subscription_required") return { ok: false, message: rpcErrorMessage(data.code) };
  if (!error && data?.code === "privacy_incomplete") return { ok: false, message: "Mientras el registro de clientes esté abierto no puedes dejar vacíos el responsable, el domicilio ni el correo de privacidad." };
  if (!error && data?.code === "invalid_request") return { ok: false, message: "La base rechazó un texto. Revisa longitudes y signos." };
  if (error || !data?.ok) return { ok: false, message: "No se pudo guardar. Verifica que la migración de marca esté aplicada." };
  revalidatePath("/negocio", "layout");
  revalidatePath(customerPaths(session.membership.business_slug).home, "layout");
  return { ok: true, message: "Cambios guardados. Ya se ven en tu página pública." };
}
