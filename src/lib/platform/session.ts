import "server-only";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { platformContextSchema } from "@/domain/platform/business";
import { LOGIN_PATH, PLATFORM_SECOND_FACTOR_PATH, safePlatformPath } from "@/domain/staff/routes";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type PlatformAccess =
  | { status: "not_configured" }
  | { status: "anonymous" }
  | { status: "error" }
  | { status: "none" }
  | { status: "admin"; userId: string; email: string | null; mfaPending: boolean; mfaEnrolled: boolean };

/**
 * ¿La persona administra la plataforma? Lo decide `private.platform_admins` en la base,
 * nunca el correo ni los metadatos de la sesión. Una vez por petición (ADR-038).
 */
export const getPlatformAccess = cache(async (): Promise<PlatformAccess> => {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { status: "not_configured" };
  const { data: claimsData } = await supabase.auth.getClaims();
  const claims = claimsData?.claims;
  if (!claims?.sub) return { status: "anonymous" };

  const { data, error } = await supabase.rpc("get_platform_context");
  const parsed = platformContextSchema.safeParse(data);
  if (error || !parsed.success) return { status: "error" };
  if (!parsed.data.ok) return { status: "anonymous" };
  if (!parsed.data.is_admin) return { status: "none" };
  return {
    status: "admin",
    userId: claims.sub,
    email: typeof claims.email === "string" ? claims.email : null,
    mfaPending: parsed.data.mfa_pending,
    mfaEnrolled: parsed.data.mfa_enrolled,
  };
});

/** Para enlaces y redirecciones. Si la consulta falla responde `false`: el acceso del personal no depende del panel. */
export async function isPlatformAdmin(): Promise<boolean> {
  return (await getPlatformAccess()).status === "admin";
}

/**
 * Barrera de cada página y acción del panel. Sin sesión, al login; quien no administra
 * recibe 404; sin segundo paso, a inscribirlo o confirmarlo. Las RPC lo comprueban otra vez.
 */
export async function requirePlatformAdmin(options: { allowPendingSecondFactor?: boolean } = {}) {
  const access = await getPlatformAccess();
  if (access.status === "error") throw new Error("get_platform_context falló");
  const current = safePlatformPath((await headers()).get("x-ruta-actual"));
  if (access.status === "not_configured" || access.status === "anonymous") redirect(`${LOGIN_PATH}?siguiente=${encodeURIComponent(current)}`);
  if (access.status === "none") notFound();
  if (access.mfaPending && !options.allowPendingSecondFactor) redirect(`${PLATFORM_SECOND_FACTOR_PATH}?siguiente=${encodeURIComponent(current)}`);
  return access;
}
