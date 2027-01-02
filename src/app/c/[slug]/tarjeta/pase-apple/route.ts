import { customerPaths, isValidBusinessSlug } from "@/domain/customer/business-route";
import { appleAppliesTo } from "@/domain/wallet/apple-config";
import { createLimiter } from "@/lib/security/limiter";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { appleWalletConfig, issueApplePass } from "@/lib/wallet/apple";

/** Cada descarga firma un pase: freno por tarjeta. */
const allow = createLimiter(10, 60_000);
const ERRORS: Record<string, string> = { program_closed: "programa", rate_limited: "espera" };

/**
 * Descarga el pase de Apple Wallet del cliente con sesión (ADR-053). Es una ruta porque Safari abre Wallet al recibir el
 * archivo. Nada llega por la dirección: la tarjeta sale de la sesión. Si algo falla, regresa a la tarjeta con el motivo.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  if (!isValidBusinessSlug(slug)) return new Response(null, { status: 404 });
  const back = (to: string) => new Response(null, { status: 303, headers: { Location: to, "Cache-Control": "no-store" } });
  const failed = (code: string) => back(`${customerPaths(slug).card}?wallet=${ERRORS[code] ?? "error"}#wallet-titulo`);

  const config = appleWalletConfig();
  if (!config || !appleAppliesTo(config, slug)) return failed("not_configured");
  const supabase = await createSupabaseServerClient();
  if (!supabase) return failed("not_configured");
  const { data } = await supabase.rpc("get_my_card", { p_business_slug: slug });
  const cardId = data?.ok ? (data.card?.id as string | undefined) : undefined;
  if (!cardId) return back(customerPaths(slug).card);
  if (!allow(cardId)) return failed("rate_limited");
  try {
    const pass = await issueApplePass(cardId);
    return pass.ok ? pass.response : failed(pass.code);
  } catch {
    return failed("unavailable");
  }
}
