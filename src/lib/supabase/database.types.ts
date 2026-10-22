export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type MembershipRole = "owner" | "manager" | "staff";
export type LedgerEventType = "earn" | "redeem" | "reverse" | "manual_adjustment";
export type LedgerEventStatus = "accepted" | "rejected" | "reversed";

type Table<Row, Insert = Row, Update = Partial<Insert>> = {
  Row: Row;
  Insert: Insert;
  Update: Update;
  Relationships: [];
};

export type Database = {
  public: {
    Tables: {
      businesses: Table<
        {
          id: string;
          name: string;
          slug: string;
          timezone: string;
          created_at: string;
        },
        {
          id?: string;
          name: string;
          slug: string;
          timezone?: string;
          created_at?: string;
        }
      >;
      branches: Table<
        {
          id: string;
          business_id: string;
          name: string;
          address: string | null;
          active: boolean;
          created_at: string;
        },
        {
          id?: string;
          business_id: string;
          name: string;
          address?: string | null;
          active?: boolean;
          created_at?: string;
        }
      >;
      business_memberships: Table<
        {
          user_id: string;
          business_id: string;
          role: MembershipRole;
          active: boolean;
          created_at: string;
        },
        {
          user_id: string;
          business_id: string;
          role: MembershipRole;
          active?: boolean;
          created_at?: string;
        }
      >;
      branch_memberships: Table<
        {
          user_id: string;
          branch_id: string;
          created_at: string;
        },
        {
          user_id: string;
          branch_id: string;
          created_at?: string;
        }
      >;
      customers: Table<
        {
          id: string;
          business_id: string;
          auth_user_id: string | null;
          verified_email: string | null;
          verified_phone: string | null;
          display_name: string | null;
          created_at: string;
          updated_at: string;
        },
        {
          id?: string;
          business_id: string;
          auth_user_id?: string | null;
          verified_email?: string | null;
          verified_phone?: string | null;
          display_name?: string | null;
          created_at?: string;
          updated_at?: string;
        }
      >;
      campaign_versions: Table<
        {
          id: string;
          business_id: string;
          name: string;
          stamps_required: number;
          reward_description: string;
          reward_value_cap_mxn: number;
          starts_at: string;
          ends_at: string | null;
          created_by: string | null;
          created_at: string;
        },
        {
          id?: string;
          business_id: string;
          name: string;
          stamps_required: number;
          reward_description: string;
          reward_value_cap_mxn: number;
          starts_at: string;
          ends_at?: string | null;
          created_by?: string | null;
          created_at?: string;
        }
      >;
      nfc_installations: Table<
        {
          id: string;
          branch_id: string;
          public_identifier: string;
          label: string | null;
          active: boolean;
          created_at: string;
        },
        {
          id?: string;
          branch_id: string;
          public_identifier: string;
          label?: string | null;
          active?: boolean;
          created_at?: string;
        }
      >;
      ledger_events: Table<
        {
          id: string;
          business_id: string;
          branch_id: string;
          customer_id: string;
          actor_user_id: string | null;
          campaign_version_id: string | null;
          event_type: LedgerEventType;
          status: LedgerEventStatus;
          stamps_delta: number;
          purchase_reference_hash: string | null;
          idempotency_key: string;
          source: "employee" | "admin" | "system";
          reason: string | null;
          validation: Json;
          occurred_at: string;
          created_at: string;
        },
        {
          id?: string;
          business_id: string;
          branch_id: string;
          customer_id: string;
          actor_user_id?: string | null;
          campaign_version_id?: string | null;
          event_type: LedgerEventType;
          status?: LedgerEventStatus;
          stamps_delta: number;
          purchase_reference_hash?: string | null;
          idempotency_key: string;
          source: "employee" | "admin" | "system";
          reason?: string | null;
          validation?: Json;
          occurred_at?: string;
          created_at?: string;
        }
      >;
    };
    Views: Record<string, never>;
    Functions: {
      is_business_member: { Args: { target_business_id: string }; Returns: boolean };
      is_branch_member: { Args: { target_branch_id: string }; Returns: boolean };
    };
    Enums: {
      membership_role: MembershipRole;
      ledger_event_type: LedgerEventType;
      ledger_event_status: LedgerEventStatus;
    };
    CompositeTypes: Record<string, never>;
  };
};
