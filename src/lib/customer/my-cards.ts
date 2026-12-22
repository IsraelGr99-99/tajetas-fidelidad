import "server-only";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type MyBusiness = { slug: string; name: string };

/**
 * Negocios donde la persona con sesión tiene tarjeta (activa o desactivada).
 * RLS solo deja leer los registros propios; el filtro por `auth_user_id` evita además
 * que un owner/admin vea aquí a los clientes de su negocio.
 */
export async function getMyBusinesses(): Promise<MyBusiness[]> {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return [];
  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub;
  if (!userId) return [];
  const { data, error } = await supabase.from("customers").select("businesses(slug, name)")
    .eq("auth_user_id", userId).in("status", ["active", "disabled"]);
  if (error) throw new Error(`No se pudieron leer tus tarjetas (${error.code ?? "sin código"})`);
  return data.flatMap((row) => row.businesses as MyBusiness | MyBusiness[] | null ?? []).sort((a, b) => a.name.localeCompare(b.name, "es-MX"));
}
