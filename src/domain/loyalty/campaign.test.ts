import { describe, expect, test } from "vitest";
import { formatMxn } from "@/lib/format";
import { campaignRulesSchema, describeProgress, describeRewardCap } from "./campaign";

const RULES = {
  name: "Tarjeta de sellos",
  rewardDescription: "Una recompensa de cortesía",
  stampsRequired: 9,
  rewardCap: { kind: "min_eligible_item_in_completing_ticket", maxCents: null },
};

describe("reglas de campaña", () => {
  test("acepta una regla con tope por producto del ticket: 1 sello por compra", () => {
    expect(campaignRulesSchema.parse(RULES)).toMatchObject({ ...RULES, stampsPerPurchase: 1 });
  });

  test("rechaza valores fuera de rango y campos desconocidos", () => {
    const base = campaignRulesSchema.parse(RULES);
    expect(campaignRulesSchema.safeParse({ ...base, stampsRequired: 0 }).success).toBe(false);
    expect(campaignRulesSchema.safeParse({ ...base, stampsPerPurchase: 10 }).success).toBe(false);
    expect(campaignRulesSchema.safeParse({ ...base, rewardCap: { kind: "fixed", maxCents: null } }).success).toBe(false);
    expect(campaignRulesSchema.safeParse({ ...base, saldoInicial: 50 }).success).toBe(false);
  });

  test("aplica valores por defecto conservadores", () => {
    const parsed = campaignRulesSchema.parse({
      name: "Prueba",
      rewardDescription: "Un postre",
      stampsRequired: 5,
      rewardCap: { kind: "fixed", maxCents: 5000 },
    });
    expect(parsed).toMatchObject({ stampsPerPurchase: 1, minSecondsBetweenEarns: 600, maxEarnsPerDay: 3 });
  });
});

describe("progreso", () => {
  test("describe avance y recompensas", () => {
    expect(describeProgress({ stampsBalance: 4, stampsRequired: 9, rewardsAvailable: 0 })).toMatchObject({
      filled: 4,
      remaining: 5,
      label: "4 de 9 sellos",
    });
    expect(describeProgress({ stampsBalance: 0, stampsRequired: 9, rewardsAvailable: 2 }).label).toBe(
      "Tienes 2 recompensas listas para canjear",
    );
  });

  test("rechaza saldos inválidos", () => {
    expect(() => describeProgress({ stampsBalance: -1, stampsRequired: 9, rewardsAvailable: 0 })).toThrow(RangeError);
  });

  test("texto del tope de recompensa", () => {
    expect(describeRewardCap({ kind: "fixed", maxCents: 6500 }, formatMxn)).toMatch(/^Hasta \$65\.00$/);
    expect(describeRewardCap({ kind: "min_eligible_item_in_completing_ticket", maxCents: 8000 }, formatMxn)).toContain("$80.00");
  });
});
