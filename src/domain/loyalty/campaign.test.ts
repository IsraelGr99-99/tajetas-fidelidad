import { describe, expect, test } from "vitest";
import { GENERIC_REWARD, describeProgress, missingProgramData, programFormSchema } from "./campaign";

const FORM = {
  name: " Tarjeta de sellos ", rewardDescription: "Un corte gratis", rewardConditions: "", stampConditions: "Cortes y barba\r\nSin cortesías",
  stampsRequired: "9", stampsPerPurchase: "1", minMinutesBetweenEarns: "10", maxEarnsPerDay: "3",
};
const errors = (change: Partial<Record<keyof typeof FORM, string>>) => {
  const r = programFormSchema.safeParse({ ...FORM, ...change });
  return r.success ? [] : r.error.issues.map((i) => String(i.path[0]));
};

describe("formulario del programa", () => {
  test("convierte el formulario en la regla que se publica, sin tope en dinero", () => {
    // `toEqual` exacto: un tope enviado a mano tampoco pasa a la regla.
    expect(programFormSchema.parse({ ...FORM, capKind: "fixed", capMax: "65" })).toEqual({
      name: "Tarjeta de sellos", rewardDescription: "Un corte gratis", rewardConditions: null, stampConditions: "Cortes y barba\nSin cortesías",
      stampsRequired: 9, stampsPerPurchase: 1, minSecondsBetweenEarns: 600, maxEarnsPerDay: 3,
    });
  });

  test.each<[Partial<typeof FORM>, string]>([
    [{ stampConditions: "" }, "stampConditions"], [{ stampConditions: "  \n " }, "stampConditions"], [{ stampConditions: "ab" }, "stampConditions"],
    [{ stampConditions: "x".repeat(281) }, "stampConditions"], [{ stampConditions: "<script>alert(1)</script>" }, "stampConditions"],
    [{ rewardConditions: "x".repeat(281) }, "rewardConditions"], [{ rewardConditions: "a > b" }, "rewardConditions"], [{ rewardConditions: "con\ttabulador" }, "rewardConditions"],
    [{ stampsRequired: "0" }, "stampsRequired"], [{ stampsRequired: "51" }, "stampsRequired"], [{ stampsRequired: "" }, "stampsRequired"], [{ stampsRequired: "2.5" }, "stampsRequired"],
    [{ stampsPerPurchase: "0" }, "stampsPerPurchase"], [{ stampsPerPurchase: "6" }, "stampsPerPurchase"], [{ stampsPerPurchase: "-1" }, "stampsPerPurchase"],
    [{ minMinutesBetweenEarns: "1441" }, "minMinutesBetweenEarns"], [{ maxEarnsPerDay: "21" }, "maxEarnsPerDay"],
    [{ name: "ab" }, "name"], [{ rewardDescription: "<b>Uno</b>" }, "rewardDescription"],
  ])("rechaza %j y lo marca en su campo", (change, field) => expect(errors(change)).toEqual([field]));

  test("los límites exactos se aceptan", () => {
    expect(errors({ stampConditions: "x".repeat(280), rewardConditions: "abc", stampsRequired: "50", stampsPerPurchase: "5", minMinutesBetweenEarns: "0", maxEarnsPerDay: "20" })).toEqual([]);
  });
});

test("programa completo: recompensa propia y qué compras suman", () => {
  expect(missingProgramData(null)).toEqual(["un programa activo"]);
  expect(missingProgramData({ reward_description: GENERIC_REWARD, stamp_conditions: null })).toEqual(["una recompensa propia", "qué compras suman sello"]);
  expect(missingProgramData({ reward_description: "Un corte", stamp_conditions: "Cortes" })).toEqual([]);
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
});
