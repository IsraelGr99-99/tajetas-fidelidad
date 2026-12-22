export function isValidBusinessSlug(value: string): boolean {
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value) && value.length <= 60;
}

/** Rutas públicas de un negocio. Todos usan las mismas; ninguna depende de un slug concreto. */
export function customerPaths(slug: string) {
  if (!isValidBusinessSlug(slug)) throw new Error("Negocio inválido");
  const home = `/c/${slug}`;
  return { home, card: `${home}/tarjeta`, access: `${home}/tarjeta/acceso`, privacy: `${home}/privacidad` };
}
