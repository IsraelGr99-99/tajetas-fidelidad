import { describe, expect, test } from "vitest";
import { hasModules, staffContextSchema } from "./permissions";

describe("módulos por negocio (ADR-034)", () => {
  test("sin módulos o sin el campo, solo hay fidelidad", () => {
    expect(hasModules({}, "pos")).toBe(false);
    expect(hasModules({ enabled_modules: [] }, "inventory")).toBe(false);
  });
  test("exige todos los módulos pedidos", () => {
    const membership = { enabled_modules: ["pos", "finance"] };
    expect(hasModules(membership, "pos")).toBe(true);
    expect(hasModules(membership, "pos", "finance")).toBe(true);
    expect(hasModules(membership, "pos", "inventory")).toBe(false);
  });
  test("el contrato de get_staff_context conserva enabled_modules", () => {
    const parsed = staffContextSchema.parse({ ok: true, memberships: [{
      staff_member_id: "11111111-1111-4111-8111-111111111111", display_name: "Ana", role: "owner",
      business_id: "00000000-0000-4000-8000-000000000001", business_slug: "cafe-nomada", business_name: "Café Nómada",
      is_demo: false, enabled_modules: ["pos", "inventory", "finance"], branches: [],
    }] });
    expect(parsed.ok && parsed.memberships[0].enabled_modules).toEqual(["pos", "inventory", "finance"]);
  });
});
