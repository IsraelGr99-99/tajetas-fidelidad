/**
 * La app muestra los formularios de acceso solo si hay configuración pública de Supabase
 * (misma condición que `publicSupabaseConfig()` en `src/lib/supabase/config.ts`). Sin ella
 * (por ejemplo en la CI, que no usa secretos) muestra el estado honesto de "no configurado",
 * y las pruebas comprueban ese estado.
 */
export const supabaseConfigured = Boolean(
  process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
);

/** Negocio del seed. Con una base conectada, define E2E_BUSINESS_SLUG con uno que exista en ella. */
export const BUSINESS_PATH = `/c/${process.env.E2E_BUSINESS_SLUG ?? "negocio-ejemplo"}`;

export const NOT_CONFIGURED_REASON =
  "Requiere configuración pública de Supabase; sin ella se prueba el estado no configurado";
