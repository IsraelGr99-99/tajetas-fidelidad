import { z } from "zod";
import { contrastRatio, type CardTheme } from "@/domain/loyalty/branding";
import { stampsText } from "@/domain/loyalty/stamps";
import type { BusinessProfile } from "./business-profile";

/** Regla vigente que cualquiera puede ver en la página del negocio. Nula sin programa activo: no se promete nada. */
export type PublicRule = { stampsRequired: number; reward: string };
export type PublicBusiness = BusinessProfile & { rule: PublicRule | null };

const ruleSchema = z.object({ stamps_required: z.number().int().min(1).max(50), reward_description: z.string().trim().min(1) })
  .transform((r): PublicRule => ({ stampsRequired: r.stamps_required, reward: r.reward_description }));

/** La app anterior a ADR-045 no la recibía: si falta o no se entiende, tampoco se promete. */
export function parsePublicRule(value: unknown): PublicRule | null {
  const parsed = ruleSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export const ruleText = (rule: PublicRule) => `Junta ${stampsText(rule.stampsRequired)} y gana: ${rule.reward}`;

/** Sellos marcados en la tarjeta de ejemplo: algunos, nunca todos. */
export const sampleBalance = (required: number) => Math.min(3, Math.floor(required / 2));

/** Color de la marca que se lee sobre papel blanco (AA); negro si ninguno alcanza. */
export function inkOnPaper(theme: Pick<CardTheme, "background" | "secondary">): string {
  return [theme.background, theme.secondary].find((color) => contrastRatio(color, "#ffffff") >= 4.5) ?? "#000000";
}
