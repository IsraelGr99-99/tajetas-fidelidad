import "server-only";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const count = z.coerce.number().int().nonnegative();
const summary = z.object({
  ok: z.literal(true),
  customers_total: count,
  customers_new_7d: count,
  earns_today: count,
  earns_7d: count,
  redeems_7d: count,
  reversals_7d: count,
  rewards_outstanding: count,
  staff_active: count,
});
export type BusinessSummary = z.infer<typeof summary>;

/** Actividad real del programa (`business_summary`, solo owner/admin). `null` si no se pudo consultar. */
export async function getBusinessSummary(businessId: string): Promise<BusinessSummary | null> {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return null;
  const { data, error } = await supabase.rpc("business_summary", { p_business_id: businessId });
  if (error) return null;
  const parsed = summary.safeParse(data);
  return parsed.success ? parsed.data : null;
}
