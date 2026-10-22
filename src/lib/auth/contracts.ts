import type { MembershipRole } from "@/lib/supabase/database.types";

export type BusinessRole = MembershipRole;

export type AuthContact =
  | { email: string; phone?: never }
  | { phone: string; email?: never };

export const BUSINESS_ROLES: readonly BusinessRole[] = ["owner", "manager", "staff"];

export const BUSINESS_ROLE_RANK: Readonly<Record<BusinessRole, number>> = {
  staff: 1,
  manager: 2,
  owner: 3,
};

export type Permission =
  | "business:read"
  | "business:manage"
  | "branch:read"
  | "branch:manage"
  | "loyalty:write";

export const ROLE_PERMISSIONS: Readonly<Record<BusinessRole, readonly Permission[]>> = {
  staff: ["business:read", "branch:read", "loyalty:write"],
  manager: ["business:read", "business:manage", "branch:read", "branch:manage", "loyalty:write"],
  owner: ["business:read", "business:manage", "branch:read", "branch:manage", "loyalty:write"],
};

export type AuthenticatedUser = {
  id: string;
  email: string | null;
  phone: string | null;
  user_metadata: Record<string, unknown>;
};

export type BusinessMembership = {
  businessId: string;
  role: BusinessRole;
};

export type BranchMembership = {
  businessId: string;
  branchId: string;
  branchName: string;
};

export type AuthContext = {
  user: AuthenticatedUser;
  businesses: BusinessMembership[];
  branches: BranchMembership[];
};

export type CustomerAuthorization = {
  customerId: string;
  businessId: string;
};

export type LedgerEventAuthorization = {
  eventId: string;
  businessId: string;
  branchId: string;
};

export function meetsMinimumRole(role: BusinessRole, minimumRole: BusinessRole) {
  return BUSINESS_ROLE_RANK[role] >= BUSINESS_ROLE_RANK[minimumRole];
}

export function hasPermission(role: BusinessRole, permission: Permission) {
  return ROLE_PERMISSIONS[role].includes(permission);
}
