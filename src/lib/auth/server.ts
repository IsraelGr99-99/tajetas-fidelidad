import "server-only";

import type { User } from "@supabase/supabase-js";

import {
  type AuthContext,
  type AuthenticatedUser,
  type BusinessRole,
  type CustomerAuthorization,
  type LedgerEventAuthorization,
  hasPermission,
  meetsMinimumRole,
} from "./contracts";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export class AuthenticationRequiredError extends Error {
  constructor() {
    super("Se requiere una sesión autenticada.");
    this.name = "AuthenticationRequiredError";
  }
}

export class AuthorizationError extends Error {
  constructor(message = "No tienes permisos para acceder a este recurso.") {
    super(message);
    this.name = "AuthorizationError";
  }
}

function toAuthenticatedUser(user: User): AuthenticatedUser {
  return {
    id: user.id,
    email: user.email ?? null,
    phone: user.phone ?? null,
    user_metadata: user.user_metadata,
  };
}

export async function getAuthenticatedUser(): Promise<AuthenticatedUser | null> {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.getUser();

  if (error || !data.user) return null;
  return toAuthenticatedUser(data.user);
}

export async function requireAuthenticatedUser() {
  const user = await getAuthenticatedUser();
  if (!user) throw new AuthenticationRequiredError();
  return user;
}

export async function getAuthContext(): Promise<AuthContext | null> {
  const supabase = await createSupabaseServerClient();
  const { data: authData, error: authError } = await supabase.auth.getUser();

  if (authError || !authData.user) return null;

  const [businessMembershipsResult, branchMembershipsResult] = await Promise.all([
    supabase
      .from("business_memberships")
      .select("business_id, role")
      .eq("user_id", authData.user.id)
      .eq("active", true),
    supabase
      .from("branch_memberships")
      .select("branch_id")
      .eq("user_id", authData.user.id),
  ]);

  if (businessMembershipsResult.error) throw businessMembershipsResult.error;
  if (branchMembershipsResult.error) throw branchMembershipsResult.error;

  const branchIds = branchMembershipsResult.data.map(({ branch_id }) => branch_id);
  const branchesResult = branchIds.length
    ? await supabase.from("branches").select("id, business_id, name, active").in("id", branchIds).eq("active", true)
    : { data: [], error: null };

  if (branchesResult.error) throw branchesResult.error;

  return {
    user: toAuthenticatedUser(authData.user),
    businesses: businessMembershipsResult.data.map((membership) => ({
      businessId: membership.business_id,
      role: membership.role,
    })),
    branches: branchesResult.data.map((branch) => ({
      businessId: branch.business_id,
      branchId: branch.id,
      branchName: branch.name,
    })),
  };
}

export async function requireAuthContext() {
  const context = await getAuthContext();
  if (!context) throw new AuthenticationRequiredError();
  return context;
}

export async function requireBusinessAccess(
  businessId: string,
  minimumRole: BusinessRole = "staff",
) {
  const context = await requireAuthContext();
  const membership = context.businesses.find(({ businessId: id }) => id === businessId);

  if (!membership || !meetsMinimumRole(membership.role, minimumRole)) {
    throw new AuthorizationError("No tienes el rol requerido en este negocio.");
  }

  return { context, membership };
}

export async function requireBranchAccess(
  businessId: string,
  branchId: string,
  permission: "branch:read" | "branch:manage" | "loyalty:write" = "branch:read",
) {
  const { context, membership } = await requireBusinessAccess(businessId);
  const branch = context.branches.find(
    ({ businessId: id, branchId: candidateId }) => id === businessId && candidateId === branchId,
  );

  if (!branch || !hasPermission(membership.role, permission)) {
    throw new AuthorizationError("No tienes acceso a esta sucursal.");
  }

  return { context, membership, branch };
}

export async function requireCustomerAccess(
  businessId: string,
  customerId: string,
): Promise<{ context: AuthContext; membership: { businessId: string; role: BusinessRole }; customer: CustomerAuthorization }> {
  const { context, membership } = await requireBusinessAccess(businessId);
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from("customers")
    .select("id, business_id")
    .eq("id", customerId)
    .eq("business_id", businessId)
    .maybeSingle();

  if (error) throw error;
  if (!data) throw new AuthorizationError("No tienes acceso a este cliente.");

  return {
    context,
    membership,
    customer: { customerId: data.id, businessId: data.business_id },
  };
}

export async function requireLedgerEventAccess(
  businessId: string,
  eventId: string,
  permission: "branch:read" | "branch:manage" | "loyalty:write" = "branch:read",
): Promise<{ context: AuthContext; membership: { businessId: string; role: BusinessRole }; event: LedgerEventAuthorization }> {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from("ledger_events")
    .select("id, business_id, branch_id")
    .eq("id", eventId)
    .eq("business_id", businessId)
    .maybeSingle();

  if (error) throw error;
  if (!data) throw new AuthorizationError("No tienes acceso a este evento.");

  const { context, membership } = await requireBranchAccess(businessId, data.branch_id, permission);

  return {
    context,
    membership,
    event: { eventId: data.id, businessId: data.business_id, branchId: data.branch_id },
  };
}
