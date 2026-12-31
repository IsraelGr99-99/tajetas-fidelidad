import { expect, test } from "vitest";
import { PLATFORM_PRIVACY_VERSION, TERMS_VERSION, signupErrorMessage, signupSchema, toBusinessSlug } from "./onboarding";

test("normaliza un nombre de negocio a URL estable", () => {
  expect(toBusinessSlug("Heladería Sol & Luna")).toBe("heladeria-sol-luna");
  expect(toBusinessSlug("  Repostería   Lunés ")).toBe("reposteria-lunes");
});

const form = { ownerName: "Ana", name: "Heladería Sol", slug: "heladeria-sol", branchName: "Centro", stampsRequired: "8", rewardDescription: "Un helado sencillo", terms: "on" };

test("el registro exige aceptar los textos y no toma el correo del formulario", () => {
  expect(signupSchema.parse({ ...form, ownerEmail: "otra@correo.test", business_id: "x" })).toEqual({ ...form, stampsRequired: 8 });
  for (const terms of [undefined, "", "off"]) {
    const r = signupSchema.safeParse({ ...form, terms });
    expect(r.error?.issues[0]).toMatchObject({ path: ["terms"], message: expect.stringContaining("acepta los términos") });
  }
});

test("las versiones aceptadas tienen el formato que exige la base y se declaran borrador", () => {
  for (const version of [TERMS_VERSION, PLATFORM_PRIVACY_VERSION]) expect(version).toMatch(/^\d{4}-\d{2}-\d{2}-borrador$/);
});

test("cada rechazo del registro tiene su texto", () => {
  const generic = signupErrorMessage("codigo_desconocido");
  for (const code of ["signup_closed", "email_unverified", "mfa_required", "owner_is_platform_admin", "trial_used", "slug_taken", "slug_reserved", "rate_limited", "invalid_request"]) {
    expect({ code, generic: signupErrorMessage(code) === generic }).toEqual({ code, generic: false });
  }
});
