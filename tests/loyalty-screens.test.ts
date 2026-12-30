import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/actions/bar", () => ({}));
const { BarFlow } = await import("@/app/(personal)/barra/BarFlow");

const claim = {
  ok: true as const, purpose: "identify" as const, hold: "h", holdExpiresAt: "2999-01-01T00:00:00Z", displayName: "Ana", contactMasked: null,
  stampsBalance: 2, rewardsBalance: 2, stampsRequired: 4, rewardDescription: "Recompensa NUEVA",
  pendingRewards: [
    { description: "Recompensa VIEJA", earnedAt: "2026-12-01T18:00:00Z" },
    { description: "Recompensa INTERMEDIA", earnedAt: "2026-12-10T18:00:00Z" },
  ],
  earnPreview: [1, 2, 3].map((n) => ({ stampsAdded: n, rewardIssued: n > 1, stampsBalance: n > 1 ? n - 2 : 3 })),
  earnLimit: { maxPerDay: 3, earnedToday: 3, blocked: "daily_limit" as const, retryAfterSeconds: 0 },
};
const render = (initialClaim: Parameters<typeof BarFlow>[0]["initialClaim"]) =>
  renderToStaticMarkup(createElement(BarFlow, { catalog: [], branchName: "Centro", initialClaim }));

test("en una visita la barra muestra la regla real, lo ya ganado y el máximo diario", () => {
  const html = render(claim);
  expect(html).toContain("hasta 3 por compra");
  expect(html).toContain("llegó al máximo de 3 compras con sello");
  expect(html.indexOf("Recompensa VIEJA")).toBeGreaterThan(0);
  expect(html.indexOf("Recompensa VIEJA")).toBeLessThan(html.indexOf("Recompensa INTERMEDIA"));
  expect(html).not.toContain("Recompensa NUEVA");
});

test("en un canje se nombra la recompensa que se descuenta y el orden de las demás", () => {
  const html = render({ ...claim, purpose: "redeem", rewardDescription: "Recompensa VIEJA" });
  expect(html).toContain("la primera que ganó");
  expect(html).toContain("Se canjea primero");
  expect(html).not.toContain("Recompensa NUEVA");
});
