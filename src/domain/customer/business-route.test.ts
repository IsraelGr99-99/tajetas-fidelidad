import { expect, test } from "vitest";
import { customerPaths, isValidBusinessSlug } from "./business-route";

test("todos los negocios usan las mismas rutas bajo /c/[slug]", () => {
  expect(customerPaths("heladeria-sol")).toEqual({
    home: "/c/heladeria-sol", card: "/c/heladeria-sol/tarjeta", access: "/c/heladeria-sol/tarjeta/acceso",
    privacy: "/c/heladeria-sol/privacidad",
  });
});

test.each(["", "../otro", "Café", "cafE", "a--b", "-a", "a-", "a".repeat(61)])("rechaza slug inválido %s", (slug) => {
  expect(isValidBusinessSlug(slug)).toBe(false);
  expect(() => customerPaths(slug)).toThrow("Negocio inválido");
});
