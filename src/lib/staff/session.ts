import "server-only";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { type Capability, type Membership, can, resolveActiveBranch, resolveActiveMembership, staffContextSchema } from "@/domain/staff/permissions";
import { BRANCH_PICKER_PATH, LOGIN_PATH, NO_ACCESS_PATH, PLATFORM_PATH, SECOND_FACTOR_PATH, safeNextPath } from "@/domain/staff/routes";
import { isPlatformAdmin } from "@/lib/platform/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/** Cookie con la sucursal elegida. No es una credencial: el servidor la valida contra los permisos. */
export const BRANCH_COOKIE = "cn_sucursal";
export const BUSINESS_COOKIE = "loyalty_business";

/** Recuerda una preferencia de la consola. En HTTP local el atributo Secure impediría conservarla; en HTTPS sí se exige. */
async function remember(name: string, value: string) {
  const origin = (await headers()).get("origin");
  (await cookies()).set(name, value, {
    httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production" && !origin?.startsWith("http://"),
    path: "/", maxAge: 60 * 60 * 24 * 30,
  });
}

/** Negocio con el que se trabaja. Al cambiarlo, la sucursal anterior deja de aplicar. */
export async function rememberBusiness(businessId: string) {
  await remember(BUSINESS_COOKIE, businessId);
  (await cookies()).delete(BRANCH_COOKIE);
}

export const rememberBranch = (branchId: string) => remember(BRANCH_COOKIE, branchId);

export type StaffSession =
  | { status: "not_configured" }
  | { status: "anonymous" }
  | { status: "no_access"; userId: string }
  | {
      status: "staff";
      userId: string;
      email: string | null;
      memberships: Membership[];
      membership: Membership;
      activeBranch: ReturnType<typeof resolveActiveBranch>;
    };

/**
 * Identidad y permisos del usuario actual, una vez por petición.
 * Identidad: JWT verificado con `getClaims()`. Permisos: `get_staff_context()` en la base.
 */
export const getStaffSession = cache(async (): Promise<StaffSession> => {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { status: "not_configured" };

  const { data: claimsData } = await supabase.auth.getClaims();
  const claims = claimsData?.claims;
  if (!claims?.sub) return { status: "anonymous" };

  const fetchContext = async () => {
    const { data, error } = await supabase.rpc("get_staff_context");
    if (error) throw new Error(`get_staff_context falló (${error.code ?? "sin código"})`);
    return staffContextSchema.parse(data);
  };
  let context = await fetchContext();
  if (!context.ok) return { status: "anonymous" };

  // Alguien invitado, sea su primer ingreso o ya personal de otro negocio: acepta sus
  // invitaciones (correo verificado) y recarga.
  if (context.memberships.length === 0 || context.pending_invitations) {
    const { data: claim } = await supabase.rpc("claim_staff_invitations");
    // Aunque `claimed` sea 0: otra petición simultánea pudo aceptarlas primero.
    if (claim?.ok) context = await fetchContext();
    if (!context.ok) return { status: "anonymous" };
  }

  const cookieStore = await cookies();
  const membership = resolveActiveMembership(context.memberships, cookieStore.get(BUSINESS_COOKIE)?.value);
  if (!membership) {
    if (context.memberships.length === 0) return { status: "no_access", userId: claims.sub };
    // Varias empresas, o preferencia anterior revocada: hay que elegir de nuevo.
    redirect("/seleccionar-negocio");
  }
  return {
    status: "staff",
    userId: claims.sub,
    email: typeof claims.email === "string" ? claims.email : null,
    memberships: context.memberships,
    membership,
    activeBranch: resolveActiveBranch(membership, cookieStore.get(BRANCH_COOKIE)?.value),
  };
});

type StaffOnly = Extract<StaffSession, { status: "staff" }>;

/** Ruta de la verificación en dos pasos que regresa a la página actual al terminar. */
export async function secondFactorUrl(): Promise<string> {
  const current = (await headers()).get("x-ruta-actual");
  const next = safeNextPath(current);
  const back = next.startsWith(SECOND_FACTOR_PATH) ? "/negocio" : next;
  return `${SECOND_FACTOR_PATH}?siguiente=${encodeURIComponent(back)}`;
}

/**
 * Exige personal autenticado; redirige a login o a “sin acceso”.
 * Owner/admin sin segundo paso (ADR-032) van a inscribir o confirmar su código,
 * salvo en las páginas que lo permiten (`allowPendingSecondFactor`: Cuenta y la
 * propia verificación, para poder cambiar de negocio o cerrar sesión).
 */
export async function requireStaff(options: { allowPendingSecondFactor?: boolean } = {}): Promise<StaffOnly> {
  const session = await getStaffSession();
  if (session.status === "not_configured" || session.status === "anonymous") redirect(LOGIN_PATH);
  // El administrador de plataforma puede no ser personal de ningún negocio: su lugar es el panel.
  if (session.status === "no_access") redirect((await isPlatformAdmin()) ? PLATFORM_PATH : NO_ACCESS_PATH);
  if (session.membership.mfa_pending && !options.allowPendingSecondFactor) redirect(await secondFactorUrl());
  return session;
}

/** Exige personal con sucursal activa elegida. */
export async function requireStaffWithBranch(returnTo: string) {
  const session = await requireStaff();
  if (!session.activeBranch) redirect(`${BRANCH_PICKER_PATH}?siguiente=${encodeURIComponent(safeNextPath(returnTo))}`);
  return { ...session, activeBranch: session.activeBranch };
}

/** Exige una capacidad; si falta, muestra “sin acceso” en vez de la página. */
export async function requireCapability(capability: Capability) {
  const session = await requireStaff();
  if (!can(session.membership.role, capability)) redirect(NO_ACCESS_PATH);
  return session;
}
