import { z } from "zod";

/**
 * Regla de una versión del programa. Es la forma que edita la consola y que
 * `publish_campaign_version` guarda de forma inmutable. PostgreSQL aplica las reglas y
 * repite estos límites; aquí solo se valida la entrada y se redactan textos.
 */
export const PROGRAM_LIMITS = { name: 80, reward: 160, conditions: 280, stamps: 50, perVisit: 5, waitMinutes: 1440, perDay: 20 } as const;

/** Recompensa genérica con la que nacen los negocios DEMO: cuenta como «sin definir». */
export const GENERIC_REWARD = "Una recompensa de cortesía";

const PLAIN = /^[^<>\p{Cc}]*$/u;
const PLAIN_MESSAGE = "Usa solo texto, sin etiquetas ni signos < >.";
const line = (max: number, empty: string) => z.string().trim().min(3, empty).max(max, `Máximo ${max} caracteres.`).regex(PLAIN, PLAIN_MESSAGE);
/** Texto breve que admite saltos de línea; vacío se guarda como `null`. */
const paragraph = z.string().transform((v) => v.replace(/\r\n?/g, "\n").trim())
  .refine((v) => v.length <= PROGRAM_LIMITS.conditions, `Máximo ${PROGRAM_LIMITS.conditions} caracteres.`)
  .refine((v) => PLAIN.test(v.replaceAll("\n", "")), PLAIN_MESSAGE)
  .refine((v) => v.length === 0 || v.length >= 3, "Escribe al menos 3 caracteres.");
const formNumber = (min: number, max: number) => {
  const message = `Escribe un número entero entre ${min} y ${max}.`;
  return z.string().trim().regex(/^\d{1,4}$/, message).transform(Number).refine((n) => n >= min && n <= max, message);
};

/** Formulario de `/negocio/programa`: valida el texto y lo convierte en la regla que se publica. */
export const programFormSchema = z.object({
  name: line(PROGRAM_LIMITS.name, "Escribe el nombre del programa (mínimo 3 caracteres)."),
  rewardDescription: line(PROGRAM_LIMITS.reward, "Describe la recompensa (mínimo 3 caracteres)."),
  stampsRequired: formNumber(1, PROGRAM_LIMITS.stamps),
  /** Máximo de sellos que el personal puede dar en una visita. */
  stampsPerPurchase: formNumber(1, PROGRAM_LIMITS.perVisit),
  /** Qué compras suman sello. Es lo que lee el personal antes de confirmar. */
  stampConditions: paragraph.refine((v) => v.length > 0, "Escribe qué compras suman sello."),
  /** Condiciones de la recompensa; quien la gane con esta versión las conserva. */
  rewardConditions: paragraph.transform((v) => v || null),
  /** Espera mínima entre visitas con sello de la misma tarjeta. */
  minMinutesBetweenEarns: formNumber(0, PROGRAM_LIMITS.waitMinutes),
  /** Máximo de visitas con sello por tarjeta y día calendario del negocio. */
  maxEarnsPerDay: formNumber(1, PROGRAM_LIMITS.perDay),
}).transform(({ minMinutesBetweenEarns, ...rules }) => ({ ...rules, minSecondsBetweenEarns: minMinutesBetweenEarns * 60 }));

export type CampaignRules = z.infer<typeof programFormSchema>;

/** Lo que falta para que el programa esté completo: una recompensa propia y qué compras suman. */
export function missingProgramData(program: { reward_description: string; stamp_conditions: string | null } | null): string[] {
  if (!program) return ["un programa activo"];
  return [
    program.reward_description === GENERIC_REWARD ? "una recompensa propia" : null,
    program.stamp_conditions ? null : "qué compras suman sello",
  ].filter((v): v is string => v !== null);
}

export type CardProgress = {
  stampsBalance: number;
  stampsRequired: number;
  rewardsAvailable: number;
};

/** Datos de presentación del progreso. Los valores vienen del servidor (proyección del ledger). */
export function describeProgress({ stampsBalance, stampsRequired, rewardsAvailable }: CardProgress) {
  if (!Number.isInteger(stampsBalance) || stampsBalance < 0) throw new RangeError("stampsBalance inválido");
  if (!Number.isInteger(stampsRequired) || stampsRequired < 1) throw new RangeError("stampsRequired inválido");
  const filled = Math.min(stampsBalance, stampsRequired);
  return {
    filled,
    remaining: stampsRequired - filled,
    ratio: filled / stampsRequired,
    hasReward: rewardsAvailable > 0,
    label:
      rewardsAvailable > 0
        ? rewardsAvailable === 1
          ? "Tienes 1 recompensa lista para canjear"
          : `Tienes ${rewardsAvailable} recompensas listas para canjear`
        : `${filled} de ${stampsRequired} sellos`,
  };
}
