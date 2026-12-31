import "server-only";
import { randomUUID } from "node:crypto";
import type { SafeImage } from "@/lib/images/sanitize";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const BUCKET = "business-logos";
export type UploadResult = { ok: true; path: string } | { ok: false; message: string };

export const STORAGE_NOT_CONFIGURED = "Falta la llave secreta de Supabase en el servidor (SUPABASE_SECRET_KEY), así que no se pueden guardar ni borrar imágenes. Avisa al administrador.";

/**
 * Escritura de logotipos públicos con la llave secreta, que OMITE RLS (ADR-037).
 *
 * Quien la llama debe haber verificado antes, con la sesión del usuario, rol
 * owner/admin, `aal2` y que el negocio es suyo.
 * Solo acepta imágenes que salieron de `sanitizeImage` y solo toca objetos dentro de
 * la carpeta del negocio. Devuelve null sin llave secreta: no hay vía alterna con la sesión.
 */
export function createLogoStorage(businessId: string) {
  const admin = createSupabaseAdminClient();
  if (!admin) return null;
  const objects = admin.storage.from(BUCKET);
  return {
    async upload(image: SafeImage): Promise<UploadResult> {
      const path = `${businessId}/${randomUUID()}.${image.extension}`;
      const { error } = await objects.upload(path, image.bytes, { contentType: image.contentType, cacheControl: "31536000", upsert: false });
      if (!error) return { ok: true, path };
      console.error("Storage rechazó una imagen", { bucket: BUCKET, status: error.statusCode });
      return {
        ok: false,
        message: Number(error.statusCode) === 404 || error.message.toLowerCase().includes("bucket not found")
          ? "No existe el espacio de imágenes en Storage. Avisa al administrador."
          : "Storage no pudo guardar la imagen. Intenta de nuevo; si continúa, avisa al administrador.",
      };
    },
    /** Un fallo aquí solo deja un objeto huérfano: se registra y no cambia el resultado de la acción. */
    async remove(path: string): Promise<void> {
      if (!path.startsWith(`${businessId}/`)) return;
      const { error } = await objects.remove([path]);
      if (error) console.error("No se pudo borrar una imagen de Storage", { bucket: BUCKET });
    },
  };
}
