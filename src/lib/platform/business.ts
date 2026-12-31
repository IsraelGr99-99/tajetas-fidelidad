import "server-only";
import { notFound } from "next/navigation";
import { z } from "zod";
import { type BusinessAccessPerson, type PlatformBusiness, businessAccessSchema, platformBusinessSchema, platformErrorMessage } from "@/domain/platform/business";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/** Un negocio para el panel. 404 si no existe; mensaje si la base lo rechazó o falló. */
export async function readPlatformBusiness(id: string): Promise<{ ok: true; business: PlatformBusiness } | { ok: false; message: string }> {
  if (!z.uuid().safeParse(id).success) notFound();
  const supabase = await createSupabaseServerClient();
  const result = await supabase?.rpc("platform_get_business", { p_business_id: id });
  if (result?.data?.code === "not_found") notFound();
  const parsed = platformBusinessSchema.safeParse(result?.data?.business);
  return parsed.success ? { ok: true, business: parsed.data } : { ok: false, message: platformErrorMessage(result?.data?.code) };
}

/** Dueños y administradores con acceso. Nulo si no se pudo consultar. */
export async function readBusinessAccess(id: string): Promise<BusinessAccessPerson[] | null> {
  const supabase = await createSupabaseServerClient();
  const result = await supabase?.rpc("platform_list_business_access", { p_business_id: id });
  const parsed = businessAccessSchema.safeParse(result?.data);
  return parsed.success ? parsed.data.people : null;
}
