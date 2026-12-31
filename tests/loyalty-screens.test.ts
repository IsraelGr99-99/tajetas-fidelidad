import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";
import { DEFAULT_CARD_THEME } from "@/domain/loyalty/branding";

vi.mock("server-only", () => ({}));
vi.mock("@/actions/bar", () => ({}));
vi.mock("@/actions/management", () => ({ publishCampaignAction: async () => ({ ok: false, message: null }) }));
const { BarFlow } = await import("@/app/(personal)/barra/BarFlow");
const { CampaignForm } = await import("@/app/(personal)/negocio/programa/CampaignForm");

const claim = {
  ok: true as const, purpose: "identify" as const, hold: "h", holdExpiresAt: "2999-01-01T00:00:00Z", displayName: "Ana", contactMasked: null,
  stampsBalance: 2, rewardsBalance: 2, stampsRequired: 4, rewardDescription: "Recompensa NUEVA", rewardConditions: "Condición NUEVA",
  stampConditions: "Cortes y barba <pagados>",
  pendingRewards: [
    { description: "Recompensa VIEJA", earnedAt: "2026-12-01T18:00:00Z", conditions: null, capCents: 6500 },
    { description: "Recompensa INTERMEDIA", earnedAt: "2026-12-10T18:00:00Z", conditions: "De lunes a jueves", capCents: null },
  ],
  earnPreview: [1, 2, 3].map((n) => ({ stampsAdded: n, rewardIssued: n > 1, stampsBalance: n > 1 ? n - 2 : 3 })),
  earnLimit: { maxPerDay: 3, earnedToday: 3, blocked: "daily_limit" as const, retryAfterSeconds: 0 },
};
const render = (initialClaim: Parameters<typeof BarFlow>[0]["initialClaim"]) => renderToStaticMarkup(createElement(BarFlow, { branchName: "Centro", theme: DEFAULT_CARD_THEME, initialClaim }));
const RETIRED = /folio|producto|ticket|catálogo|precio/i;

describe("barra: visita", () => {
  test("con más de un sello por visita ofrece de 1 al máximo, con 1 elegido", () => {
    const html = render({ ...claim, earnLimit: { ...claim.earnLimit, earnedToday: 0, blocked: null } });
    expect(html.match(/type="radio"/g)).toHaveLength(3);
    expect(html).toMatch(/<input[^>]*checked=""[^>]*value="1"|<input[^>]*value="1"[^>]*checked=""/);
    expect(html.match(/checked=""/g)).toHaveLength(1);
    expect(html).toContain("<legend");
    expect(html).toContain("Sumar 1 sello");
    expect(html).toContain("Se sumará 1 sello (2 → 3 de 4)");
  });

  test("con uno por visita no hay nada que elegir", () => {
    const html = render({ ...claim, earnPreview: claim.earnPreview.slice(0, 1) });
    expect(html).not.toContain('type="radio"');
    expect(html).toContain("Sumar 1 sello");
  });

  test("recuerda qué compras suman, escapado, y no pide producto, folio ni total", () => {
    const html = render(claim);
    expect(html).toContain("Qué compras suman sello");
    expect(html).toContain("Cortes y barba &lt;pagados&gt;");
    expect(html).not.toMatch(RETIRED);
    expect(html).not.toContain('type="text"');
    expect(render({ ...claim, stampConditions: null })).toContain("todavía no lo escribe");
  });

  test("avisa el máximo diario y muestra lo ya ganado con sus propias condiciones", () => {
    const html = render(claim);
    expect(html).toContain("llegó al máximo de 3 visitas con sello");
    expect(html).not.toContain("Se sumará");
    expect(html.indexOf("Recompensa VIEJA")).toBeGreaterThan(0);
    expect(html.indexOf("Recompensa VIEJA")).toBeLessThan(html.indexOf("Recompensa INTERMEDIA"));
    expect(html).toContain("Valor máximo: $65.00");
    expect(html).toContain("De lunes a jueves");
    expect(html).not.toContain("NUEVA");
  });

  test("con el apartado vencido solo queda escanear de nuevo", () => {
    const html = render({ ...claim, holdExpiresAt: "2020-01-01T00:00:00Z" });
    expect(html).toContain("El apartado venció");
    expect(html).toContain("Escanear de nuevo");
    expect(html).not.toContain("Sumar 1 sello");
  });
});

test("barra: en un canje se nombra la recompensa que se descuenta, sus condiciones y el orden", () => {
  const html = render({ ...claim, purpose: "redeem", rewardDescription: "Recompensa VIEJA", rewardConditions: null });
  expect(html).toContain("la primera que ganó");
  expect(html).toContain("Se canjea primero");
  expect(html).toContain("Valor máximo: $65.00");
  expect(html).not.toContain("NUEVA");
});

test("programa: pide los textos nuevos y ya no pide tope, precios ni productos", () => {
  const html = renderToStaticMarkup(createElement(CampaignForm, { current: {
    campaignId: "c", name: "Mi programa", rewardDescription: "Un corte", rewardConditions: null, stampConditions: "Cortes",
    stampsRequired: 9, stampsPerPurchase: 2, minSecondsBetweenEarns: 600, maxEarnsPerDay: 3,
  } }));
  for (const label of ["Sellos necesarios", "Sellos máximos por visita", "Recompensa", "Condiciones de la recompensa", "Qué compras suman sello", "Espera entre visitas (minutos)", "Visitas con sello por día"]) {
    expect(html).toContain(label);
  }
  expect(html).not.toMatch(/capKind|capMax|MXN|producto|campaña/i);
});
