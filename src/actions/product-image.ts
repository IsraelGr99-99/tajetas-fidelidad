"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { IMAGE_REJECTION_MESSAGES, MAX_IMAGE_BYTES, sanitizeImage } from "@/lib/images/sanitize";
import { createImageStorage, STORAGE_NOT_CONFIGURED } from "@/lib/images/storage";
import { getStaffSession } from "@/lib/staff/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type ImageState = { ok: boolean; message: string; imageUrl?: string | null; requiresVerification?: boolean };
const bucket = "product-photos";

async function context(productId: string) {
  const session = await getStaffSession();
  if (session.status !== "staff" || !["owner", "admin"].includes(session.membership.role)) return null;
  const supabase = await createSupabaseServerClient();
  if (!supabase) return null;
  const { data: product, error } = await supabase.from("products").select("id,business_id,image_path").eq("id", productId).single();
  if (error || !product || product.business_id !== session.membership.business_id) return null;
  return { supabase, product, businessId: session.membership.business_id, mfaPending: session.membership.mfa_pending };
}

export async function uploadProductImage(formData: FormData): Promise<ImageState> {
  const parsedId = z.uuid().safeParse(formData.get("productId"));
  const file = formData.get("image");
  if (!parsedId.success || !(file instanceof File) || file.size === 0 || file.size > MAX_IMAGE_BYTES) {
    return { ok: false, message: "Elige una foto JPG, PNG o WebP de hasta 2 MB." };
  }
  const ctx = await context(parsedId.data);
  if (!ctx) return { ok: false, message: "No tienes acceso a este producto." };
  if (ctx.mfaPending) return { ok: false, message: "Confirma tu identidad en dos pasos antes de subir la foto.", requiresVerification: true };
  const storage = createImageStorage(bucket, `${ctx.businessId}/${ctx.product.id}`);
  if (!storage) return { ok: false, message: STORAGE_NOT_CONFIGURED };
  const safe = await sanitizeImage(new Uint8Array(await file.arrayBuffer()), file.type, "photo");
  if (!safe.ok) return { ok: false, message: IMAGE_REJECTION_MESSAGES[safe.reason] };
  const upload = await storage.upload(safe.image);
  if (!upload.ok) return upload;
  const path = upload.path;
  const { data, error } = await ctx.supabase.rpc("set_product_image_path", { p_product_id: parsedId.data, p_image_path: path });
  if (error || !data?.ok) {
    await storage.remove(path);
    return { ok: false, message: "No se pudo asociar la foto al producto. Intenta de nuevo." };
  }
  if (data.previous_path && data.previous_path !== path) await storage.remove(data.previous_path);
  revalidatePath("/negocio/catalogo");
  return { ok: true, message: "Foto guardada. Ya aparece en el catálogo.", imageUrl: ctx.supabase.storage.from(bucket).getPublicUrl(path).data.publicUrl };
}

async function removeProductImage(formData: FormData): Promise<ImageState> {
  const parsedId = z.uuid().safeParse(formData.get("productId"));
  if (!parsedId.success) return { ok: false, message: "Producto inválido." };
  const ctx = await context(parsedId.data);
  if (!ctx) return { ok: false, message: "No tienes acceso a este producto." };
  if (ctx.mfaPending) return { ok: false, message: "Confirma tu identidad en dos pasos antes de quitar la foto.", requiresVerification: true };
  const storage = createImageStorage(bucket, `${ctx.businessId}/${ctx.product.id}`);
  if (!storage) return { ok: false, message: STORAGE_NOT_CONFIGURED };
  const { data, error } = await ctx.supabase.rpc("set_product_image_path", { p_product_id: parsedId.data, p_image_path: null });
  if (error || !data?.ok) return { ok: false, message: "No se pudo quitar la foto." };
  if (data.previous_path) await storage.remove(data.previous_path);
  revalidatePath("/negocio/catalogo");
  return { ok: true, message: "Foto retirada.", imageUrl: null };
}

export async function updateProductImage(_previous: ImageState, formData: FormData): Promise<ImageState> {
  return formData.get("intent") === "remove" ? removeProductImage(formData) : uploadProductImage(formData);
}
