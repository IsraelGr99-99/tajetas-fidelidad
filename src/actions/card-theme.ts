"use server";

import { revalidatePath } from "next/cache";
import { customerPaths } from "@/domain/customer/business-route";
import { rpcErrorMessage } from "@/domain/loyalty/messages";
import { STAMP_ICONS, accentStandsOut, isHexColor, textReads } from "@/domain/loyalty/branding";
import { IMAGE_REJECTION_MESSAGES, MAX_IMAGE_BYTES, sanitizeImage } from "@/lib/images/sanitize";
import { CARD_IMAGES, type CardImage } from "@/lib/images/sizes";
import { createLogoStorage, STORAGE_NOT_CONFIGURED } from "@/lib/images/storage";
import { getStaffSession } from "@/lib/staff/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { refreshWalletDesignAfterResponse } from "@/lib/wallet/sync";

export type CardThemeState = { ok: boolean; message: string };

const IMAGE_NAMES: Record<CardImage, string> = { logo: "Logotipo cuadrado", wide_logo: "Logotipo ancho", cover: "Foto de portada" };
const fail = (message: string): CardThemeState => ({ ok: false, message });

/**
 * Guarda el diseño completo. Campos: `background`, `secondary`, `text`, `stampIcon`; un archivo por cada imagen nueva
 * (`logo`, `wide_logo`, `cover`) y `remove` con el nombre de cada imagen que se quita. Lo que no viene se conserva.
 */
export async function saveCardTheme(_previous: CardThemeState, formData: FormData): Promise<CardThemeState> {
  const session = await getStaffSession();
  if (session.status !== "staff" || !["owner", "admin"].includes(session.membership.role)) {
    return fail("Solo el propietario o administrador puede cambiar la tarjeta.");
  }
  if (session.membership.mfa_pending) return fail("Confirma tu identidad en dos pasos antes de cambiar la tarjeta.");
  const colors = { background: String(formData.get("background") ?? ""), secondary: String(formData.get("secondary") ?? ""), text: String(formData.get("text") ?? "") };
  if (!Object.values(colors).every(isHexColor)) return fail("Elige colores válidos.");
  if (!textReads(colors)) return fail("El texto no se lee bien sobre el fondo. Toca «Corregir colores» o elige un color más claro u oscuro.");
  if (!accentStandsOut(colors)) return fail("Los sellos casi no se distinguen del fondo. Toca «Corregir colores» o elige otro color de sello.");
  const stampIcon = STAMP_ICONS.find((icon) => icon === formData.get("stampIcon"));
  if (!stampIcon) return fail("Elige un dibujo para el sello.");

  const supabase = await createSupabaseServerClient();
  if (!supabase) return fail("El servicio no está disponible en este momento. Inténtalo más tarde.");
  const businessId = session.membership.business_id;

  const files = CARD_IMAGES.flatMap((kind) => {
    const file = formData.get(kind);
    return file instanceof File && file.size > 0 ? [{ kind, file }] : [];
  });
  const removed = CARD_IMAGES.filter((kind) => formData.getAll("remove").includes(kind) && !files.some((f) => f.kind === kind));
  // Rol, segundo paso y negocio ya se verificaron con la sesión del usuario.
  const storage = files.length || removed.length ? createLogoStorage(businessId) : null;
  if ((files.length || removed.length) && !storage) return fail(STORAGE_NOT_CONFIGURED);

  // Primero se revisan todas: una imagen mala no deja otra subida a medias.
  const safe = [];
  for (const { kind, file } of files) {
    const result = file.size > MAX_IMAGE_BYTES ? { ok: false as const, reason: "too_large" as const }
      : await sanitizeImage(new Uint8Array(await file.arrayBuffer()), file.type, kind);
    if (!result.ok) return fail(`${IMAGE_NAMES[kind]}: ${IMAGE_REJECTION_MESSAGES[result.reason]}`);
    safe.push({ kind, image: result.image });
  }

  const images: Partial<Record<CardImage, string | null>> = Object.fromEntries(removed.map((kind) => [kind, null]));
  const uploaded: string[] = [];
  const discard = () => Promise.all(uploaded.map((path) => storage?.remove(path)));
  for (const { kind, image } of safe) {
    const upload = await storage!.upload(image);
    if (!upload.ok) {
      await discard();
      return upload;
    }
    uploaded.push(images[kind] = upload.path);
  }

  const { data, error } = await supabase.rpc("set_business_card_design", {
    p_business_id: businessId, p_background: colors.background, p_secondary: colors.secondary, p_text: colors.text, p_stamp_icon: stampIcon, p_images: images,
  });
  if (error || !data?.ok) {
    // Sin código no hubo respuesta: quizá sí se guardó. Es mejor dejar un archivo de sobra que una tarjeta sin su imagen.
    if (!error || error.code) await discard();
    if (!error && data?.code === "subscription_required") return fail(rpcErrorMessage(data.code, session.membership.role));
    return fail("No se pudo guardar el diseño. Actualiza la página e inténtalo de nuevo; si sigue igual, escríbenos.");
  }
  // Los archivos anteriores se borran solo cuando la tarjeta ya no los usa.
  if (Array.isArray(data.replaced) && data.replaced.length) {
    const cleanup = storage ?? createLogoStorage(businessId);
    await Promise.all(data.replaced.map((path: string) => cleanup?.remove(path)));
  }
  refreshWalletDesignAfterResponse(businessId);
  revalidatePath("/negocio/programa");
  revalidatePath(customerPaths(session.membership.business_slug).home, "layout");
  return { ok: true, message: "Diseño guardado. También se verá en las tarjetas existentes." };
}
