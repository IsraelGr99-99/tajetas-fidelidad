import { NextResponse, type NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/proxy";
import { LOGIN_PATH, NO_ACCESS_PATH, isConsolePath, safeNextPath } from "@/domain/staff/routes";
import { buildCsp, createNonce } from "@/lib/security/csp";

/** Igual que `serverActions.bodySizeLimit` en next.config.mjs. */
export const MAX_ACTION_BYTES = 3 * 1024 * 1024;

/**
 * Refresca la sesión y saca a los visitantes sin sesión de la consola del personal
 * y de la tarjeta del cliente.
 * Es solo una primera barrera: cada página y Server Action vuelve a verificar
 * identidad y permisos en el servidor, y la base de datos los valida otra vez.
 */
export async function proxy(request: NextRequest) {
  // Next corta con un 500 el envío que pasa de `bodySizeLimit`. Se responde antes, con el motivo (QA-02).
  if (request.method === "POST" && request.headers.has("next-action") && Number(request.headers.get("content-length")) > MAX_ACTION_BYTES) {
    return new NextResponse("El archivo es demasiado grande. Elige una imagen de 2 MB o menos.", { status: 413, headers: { "Content-Type": "text/plain" } });
  }
  // CSP con nonce nuevo por petición; Next lo aplica a sus propios scripts.
  const nonce = createNonce();
  const csp = buildCsp(nonce, { dev: process.env.NODE_ENV === "development", supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL });
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("x-site-locale", request.nextUrl.pathname === "/en" || request.nextUrl.pathname.startsWith("/en/") ? "en" : "es-MX");
  requestHeaders.set("Content-Security-Policy", csp);
  // Ruta actual para volver a ella tras la verificación en dos pasos. Siempre la fija
  // el proxy (sobrescribe cualquier valor del cliente) y se valida con `safeNextPath`.
  requestHeaders.set("x-ruta-actual", request.nextUrl.pathname + request.nextUrl.search);

  const { response, userId } = await updateSession(request, requestHeaders);
  response.headers.set("Content-Security-Policy", csp);
  const { pathname, search } = request.nextUrl;

  // Tarjeta del cliente: sin sesión, al acceso con código de ese negocio.
  const tenantCard = pathname.match(/^\/c\/([a-z0-9]+(?:-[a-z0-9]+)*)\/tarjeta(?:\/(.*))?$/);
  if (tenantCard && tenantCard[2] !== "acceso" && !userId) {
    const url = request.nextUrl.clone();
    url.pathname = `/c/${tenantCard[1]}/tarjeta/acceso`;
    url.search = "";
    return NextResponse.redirect(url);
  }

  if ((isConsolePath(pathname) || pathname === NO_ACCESS_PATH) && !userId) {
    const url = request.nextUrl.clone();
    url.pathname = LOGIN_PATH;
    url.search = "";
    url.searchParams.set("siguiente", safeNextPath(pathname + search));
    return NextResponse.redirect(url);
  }
  return response;
}

export const config = {
  // `api/tarjeta/estado` queda fuera: se consulta cada pocos segundos, comprueba la sesión por sí misma
  // y pasar por aquí duplicaría la verificación.
  // `api/stripe/*` tampoco usa sesión: lo autentican la firma de Stripe o el secreto de la tarea programada, y una
  // redirección cuenta como error para Stripe.
  // `api/wallet/apple/v1/` lo llama el iPhone: lo autentica el token del pase (ADR-053).
  matcher: ["/((?!api/tarjeta/estado$|api/stripe/webhook$|api/stripe/conciliar$|api/wallet/sincronizar$|api/wallet/apple/v1/|api/avisos/enviar$|_next/static|_next/image|favicon.ico|icon.svg|.*\\.(?:svg|png|jpg|jpeg|webp|ico|woff2?)$).*)"],
};
