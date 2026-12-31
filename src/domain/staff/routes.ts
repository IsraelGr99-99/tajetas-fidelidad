/** Rutas de la consola del personal: cortas y en español. */
export const CONSOLE_HOME = "/inicio";
export const LOGIN_PATH = "/entrar";
export const BRANCH_PICKER_PATH = "/cuenta";
export const NO_ACCESS_PATH = "/sin-acceso";
/** Inscripción o confirmación de la verificación en dos pasos (obligatoria para owner/admin, ADR-032). */
export const SECOND_FACTOR_PATH = "/cuenta/verificacion";

/** Panel de iautomexa (ADR-038). No depende de ser personal de un negocio. */
export const PLATFORM_PATH = "/plataforma";
export const PLATFORM_BUSINESSES_PATH = "/plataforma/negocios";
export const PLATFORM_AUDIT_PATH = "/plataforma/bitacora";
export const PLATFORM_SERVICE_PATH = "/plataforma/servicio";
/** Segundo paso del administrador de plataforma: la de arriba exige ser personal. */
export const PLATFORM_SECOND_FACTOR_PATH = "/plataforma/verificacion";

/** Dispositivos de quien administra la plataforma. */
export const PLATFORM_ACCESS_PATH = "/plataforma/mi-acceso";

/** Secciones que requieren sesión de personal (las protege `proxy.ts`). */
export const CONSOLE_PREFIXES = ["/inicio", "/barra", "/movimientos", "/negocio", "/cuenta", "/seleccionar-negocio", "/plataforma"] as const;

export function isConsolePath(pathname: string): boolean {
  return CONSOLE_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

/**
 * Evita redirecciones abiertas: solo se aceptan rutas internas de la consola.
 * Cualquier otra cosa (URLs absolutas, `//host`, `\\`, control) vuelve al inicio de la consola.
 */
export function safeNextPath(value: string | null | undefined): string {
  if (!value || typeof value !== "string" || value.length > 300) return CONSOLE_HOME;
  if (value.startsWith("//") || value.includes("\\") || /[\u0000-\u001f]/.test(value)) return CONSOLE_HOME;
  const pathname = value.split(/[?#]/)[0];
  return isConsolePath(pathname) ? value : CONSOLE_HOME;
}

export function isPlatformPath(pathname: string): boolean {
  return pathname === PLATFORM_PATH || pathname.startsWith(`${PLATFORM_PATH}/`);
}

/** Destino tras el segundo paso del panel: solo rutas del panel, y nunca la propia verificación. */
export function safePlatformPath(value: string | null | undefined): string {
  const next = safeNextPath(value);
  const pathname = next.split(/[?#]/)[0];
  return isPlatformPath(pathname) && pathname !== PLATFORM_SECOND_FACTOR_PATH ? next : PLATFORM_PATH;
}
