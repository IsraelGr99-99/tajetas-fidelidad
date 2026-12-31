import "server-only";
import { createHash } from "node:crypto";
import { headers } from "next/headers";
import { serverEnv } from "@/lib/env";
import { resolveClientIp } from "./deployment";

/**
 * IP del cliente, seudonimizada para el límite de intentos. Solo se confía en la cabecera
 * que el hosting reescribe (`TRUSTED_IP_HEADER`, validada en `src/lib/env.ts`).
 * En producción falla cerrado: sin cabecera configurada o sin IP devuelve `null` (H-19).
 */
export async function clientHash(scope: "staff-otp" | "signup-otp"): Promise<string | null> {
  serverEnv(); // valida TRUSTED_IP_HEADER (lanza si el nombre no es una cabecera válida)
  const h = await headers();
  const ip = resolveClientIp(process.env, (name) => h.get(name));
  if (!ip.ok) return null;
  return createHash("sha256").update(`${scope}:${ip.ip}`).digest("hex");
}
