"use server";

import { revalidatePath } from "next/cache";
import { customerPaths } from "@/domain/customer/business-route";
import { rpcErrorMessage } from "@/domain/loyalty/messages";
import { contrastRatio, isHexColor } from "@/domain/loyalty/branding";
import { IMAGE_REJECTION_MESSAGES, MAX_IMAGE_BYTES, sanitizeImage } from "@/lib/images/sanitize";
import { createLogoStorage, STORAGE_NOT_CONFIGURED } from "@/lib/images/storage";
import { getStaffSession } from "@/lib/staff/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type CardThemeState = { ok: boolean; message: string };

export async function saveCardTheme(_previous: CardThemeState, formData: FormData): Promise<CardThemeState> {
  const session = await getStaffSession();
  if (session.status !== "staff" || !["owner", "admin"].includes(session.membership.role)) {
    return { ok: false, message: "Solo el propietario o administrador puede cambiar la tarjeta." };
  }
  if (session.membership.mfa_pending) return { ok: false, message: "Confirma tu identidad en dos pasos antes de cambiar la tarjeta." };
  const background = String(formData.get("background") ?? "");
  const secondary = String(formData.get("secondary") ?? "");
  const text = String(formData.get("text") ?? "");
  if (![background, secondary, text].every(isHexColor)) return { ok: false, message: "Elige colores válidos." };
  if (contrastRatio(background, text) < 4.5) return { ok: false, message: "El texto necesita más contraste con el fondo. Elige un color más claro u oscuro." };
  if (contrastRatio(background, secondary) < 3) return { ok: false, message: "El acento debe destacar más sobre el fondo de la tarjeta." };

  const supabase = await createSupabaseServerClient();
  if (!supabase) return { ok: false, message: "El servicio no está disponible en este momento. Inténtalo más tarde." };
  const businessId = session.membership.business_id;
  const { data: business, error: readError } = await supabase.from("businesses").select("card_logo_path").eq("id", businessId).single();
  if (readError || !business) return { ok: false, message: "No pudimos abrir el diseño de tu tarjeta. Actualiza la página e inténtalo de nuevo." };

  const removeLogo = formData.get("intent") === "remove-logo";
  const file = formData.get("logo");
  const newLogo = !removeLogo && file instanceof File && file.size > 0 ? file : null;
  // Rol, segundo paso y negocio ya se verificaron con la sesión del usuario.
  const storage = newLogo || removeLogo ? createLogoStorage(businessId) : null;
  if ((newLogo || removeLogo) && !storage) return { ok: false, message: STORAGE_NOT_CONFIGURED };

  let logoPath: string | null = removeLogo ? null : business.card_logo_path;
  let uploaded: string | null = null;
  if (newLogo && storage) {
    if (newLogo.size > MAX_IMAGE_BYTES) return { ok: false, message: IMAGE_REJECTION_MESSAGES.too_large };
    const safe = await sanitizeImage(new Uint8Array(await newLogo.arrayBuffer()), newLogo.type);
    if (!safe.ok) return { ok: false, message: IMAGE_REJECTION_MESSAGES[safe.reason] };
    const upload = await storage.upload(safe.image);
    if (!upload.ok) return upload;
    logoPath = uploaded = upload.path;
  }

  const { data, error } = await supabase.rpc("set_business_card_theme", {
    p_business_id: businessId, p_background: background, p_secondary: secondary, p_text: text, p_logo_path: logoPath,
  });
  if (error || !data?.ok) {
    if (uploaded) await storage?.remove(uploaded);
    if (!error && data?.code === "subscription_required") return { ok: false, message: rpcErrorMessage(data.code, session.membership.role) };
    return { ok: false, message: "No se pudo guardar el diseño. Actualiza la página e inténtalo de nuevo; si sigue igual, escríbenos." };
  }
  if (data.previous_logo && data.previous_logo !== logoPath) await storage?.remove(data.previous_logo);
  revalidatePath("/negocio/programa");
  revalidatePath(customerPaths(session.membership.business_slug).home, "layout");
  return { ok: true, message: "Diseño guardado. También se verá en las tarjetas existentes." };
}
