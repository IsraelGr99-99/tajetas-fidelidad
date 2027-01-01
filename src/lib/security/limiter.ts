/**
 * Freno en memoria, por instancia del servidor: corta ráfagas antes de gastar base o procesador. No sustituye a los límites
 * de la base. Guarda pocas claves; al llenarse olvida las más viejas.
 */
export function createLimiter(max: number, windowMs: number, maxKeys = 5_000) {
  const hits = new Map<string, { count: number; until: number }>();
  return (key: string, now = Date.now()): boolean => {
    const entry = hits.get(key);
    if (entry && entry.until > now) return ++entry.count <= max;
    hits.delete(key);
    hits.set(key, { count: 1, until: now + windowMs });
    if (hits.size > maxKeys) hits.delete(hits.keys().next().value!);
    return true;
  };
}
