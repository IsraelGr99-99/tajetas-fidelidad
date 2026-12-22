/**
 * La app muestra los formularios de acceso solo si hay configuración pública de Supabase
 * (misma condición que `publicSupabaseConfig()` en `src/lib/supabase/config.ts`). Sin ella
 * (por ejemplo en la CI, que no usa secretos) muestra el estado honesto de "no configurado",
 * y las pruebas comprueban ese estado.
 */
export const supabaseConfigured = Boolean(
  process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
);

export const NOT_CONFIGURED_REASON =
  "Requiere configuración pública de Supabase; sin ella se prueba el estado no configurado";
