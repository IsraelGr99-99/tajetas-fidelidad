import { describe, expect, test } from "vitest";
import { type CardStatus, describeCardChange } from "@/domain/customer/card-status";
import { describeEarnLimit, describeEarnPreview, describeStampRule, previewFor } from "./stamps";

describe("lo que anuncia la barra", () => {
  const previews = [
    { stampsAdded: 1, rewardIssued: false, stampsBalance: 3 },
    { stampsAdded: 2, rewardIssued: true, stampsBalance: 0 },
    { stampsAdded: 3, rewardIssued: true, stampsBalance: 1 },
  ];

  test("usa el resultado de la base para esa cantidad de productos", () => {
    expect(previewFor(previews, 0)).toBeNull();
    expect(previewFor(previews, 1)).toBe(previews[0]);
    expect(previewFor(previews, 9)).toBe(previews[2]);
    expect(previewFor([], 2)).toBeNull();
  });

  test("singular, plural, tarjeta completa y sobrantes", () => {
    expect(describeEarnPreview(previews[0], 2, 4)).toBe("se sumará 1 sello (2 → 3 de 4)");
    expect(describeEarnPreview({ stampsAdded: 3, rewardIssued: false, stampsBalance: 5 }, 2, 9)).toBe("se sumarán 3 sellos (2 → 5 de 9)");
    expect(describeEarnPreview(previews[1], 2, 4)).toBe("se sumarán 2 sellos y completa su tarjeta: gana 1 recompensa y empieza una tarjeta nueva");
    expect(describeEarnPreview(previews[2], 2, 4)).toBe("se sumarán 3 sellos y completa su tarjeta: gana 1 recompensa y queda 1 sello para la siguiente");
    expect(describeEarnPreview({ stampsAdded: 1, rewardIssued: true, stampsBalance: 7 }, 9, 3)).toContain("la siguiente recompensa sale en la próxima compra");
  });

  test("límites y regla", () => {
    const limit = { maxPerDay: 3, earnedToday: 0, blocked: null, retryAfterSeconds: 0 };
    expect(describeEarnLimit(limit)).toBeNull();
    expect(describeEarnLimit({ ...limit, earnedToday: 2 })).toBe("Con esta compra llega al máximo de hoy.");
    expect(describeEarnLimit({ ...limit, maxPerDay: 1, earnedToday: 1, blocked: "daily_limit" })).toContain("máximo de 1 compra con sello");
    expect(describeEarnLimit({ ...limit, blocked: "too_soon", retryAfterSeconds: 61 })).toContain("en 2 minutos");
    expect(describeStampRule(1)).toBe("Cada compra elegible suma 1 sello");
    expect(describeStampRule(3)).toBe("Cada producto elegible suma 1 sello, hasta 3 por compra");
  });
});

describe("lo que ve el cliente cuando su tarjeta cambia", () => {
  const base: CardStatus = { version: 2, stampsBalance: 3, rewardsBalance: 0, stampsRequired: 9, tokenState: "scanned", nextReward: null, lastChange: null };
  const earn = { kind: "earn", stampsAdded: 3, rewardIssued: false, rewardDescription: null };

  test("cuenta los sellos reales", () => {
    expect(describeCardChange({ ...base, lastChange: earn })).toEqual({ title: "¡3 sellos registrados!", detail: "Llevas 3 de 9 sellos." });
    expect(describeCardChange({ ...base, stampsBalance: 1, lastChange: { ...earn, stampsAdded: 1 } }).title).toBe("¡Sello registrado!");
  });

  test("al completar dice qué ganó y cuántos sellos sobran", () => {
    expect(describeCardChange({ ...base, stampsBalance: 2, rewardsBalance: 1, lastChange: { ...earn, rewardIssued: true, rewardDescription: "Un corte" } })).toEqual({
      title: "¡Completaste tu tarjeta!", detail: "Sumaste 3 sellos y ganaste: Un corte. Te quedan 2 sellos para la siguiente.",
    });
  });

  test("al canjear nombra la recompensa entregada", () => {
    expect(describeCardChange({ ...base, rewardsBalance: 1, lastChange: { kind: "redeem", stampsAdded: 0, rewardIssued: false, rewardDescription: "Un corte" } }).detail)
      .toBe("Canjeaste: Un corte. Te queda 1 recompensa.");
  });

  test("una corrección no se celebra como un sello", () => {
    expect(describeCardChange({ ...base, lastChange: { ...earn, kind: "reverse", stampsAdded: 0 } }).title).toBe("Tu tarjeta se actualizó");
  });
});
