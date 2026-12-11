import "server-only";

import type {
  WalletConfigurationStatus,
  WalletProvider,
} from "./types";

type Environment = Record<string, string | undefined>;

const APPLE_VARIABLES = [
  "APPLE_TEAM_ID",
  "APPLE_PASS_TYPE_ID",
  "APPLE_SIGNER_CERT_BASE64",
  "APPLE_SIGNER_KEY_BASE64",
  "APPLE_WWDR_CERT_BASE64",
] as const;

const GOOGLE_VARIABLES = [
  "GOOGLE_WALLET_ISSUER_ID",
  "GOOGLE_WALLET_SERVICE_ACCOUNT_JSON",
] as const;

const isNonEmpty = (value: string | undefined): value is string =>
  typeof value === "string" && value.trim().length > 0;

const isBase64 = (value: string): boolean => {
  const normalized = value.replace(/\s/g, "");
  return normalized.length > 0 && normalized.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(normalized);
};

const status = (
  provider: WalletProvider,
  missingVariables: readonly string[],
  invalidVariables: readonly string[],
): WalletConfigurationStatus => ({
  provider,
  state:
    missingVariables.length > 0
      ? "not_configured"
      : invalidVariables.length > 0
        ? "invalid_configuration"
        : "configured",
  reason:
    missingVariables.length > 0
      ? "missing_credentials"
      : invalidVariables.length > 0
        ? "invalid_credentials"
        : "ready",
  missingVariables,
  invalidVariables,
});

export function validateAppleWalletConfiguration(
  env: Environment = process.env,
): WalletConfigurationStatus {
  const missingVariables = APPLE_VARIABLES.filter((name) => !isNonEmpty(env[name]));
  const invalidVariables: string[] = [];

  if (isNonEmpty(env.APPLE_TEAM_ID) && !/^[A-Z0-9]{10}$/.test(env.APPLE_TEAM_ID)) {
    invalidVariables.push("APPLE_TEAM_ID");
  }

  if (isNonEmpty(env.APPLE_PASS_TYPE_ID) && !/^pass\.[^\s]+$/.test(env.APPLE_PASS_TYPE_ID)) {
    invalidVariables.push("APPLE_PASS_TYPE_ID");
  }

  for (const name of [
    "APPLE_SIGNER_CERT_BASE64",
    "APPLE_SIGNER_KEY_BASE64",
    "APPLE_WWDR_CERT_BASE64",
  ] as const) {
    if (isNonEmpty(env[name]) && !isBase64(env[name])) {
      invalidVariables.push(name);
    }
  }

  return status("apple", missingVariables, invalidVariables);
}

type GoogleServiceAccount = {
  type?: unknown;
  project_id?: unknown;
  private_key?: unknown;
  client_email?: unknown;
};

function readGoogleServiceAccount(value: string | undefined): GoogleServiceAccount | null {
  if (!isNonEmpty(value)) return null;

  try {
    const parsed: unknown = JSON.parse(value);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
    return parsed as GoogleServiceAccount;
  } catch {
    return null;
  }
}

export function validateGoogleWalletConfiguration(
  env: Environment = process.env,
): WalletConfigurationStatus {
  const missingVariables = GOOGLE_VARIABLES.filter((name) => !isNonEmpty(env[name]));
  const invalidVariables: string[] = [];

  if (isNonEmpty(env.GOOGLE_WALLET_ISSUER_ID) && !/^\d+$/.test(env.GOOGLE_WALLET_ISSUER_ID)) {
    invalidVariables.push("GOOGLE_WALLET_ISSUER_ID");
  }

  const serviceAccount = readGoogleServiceAccount(env.GOOGLE_WALLET_SERVICE_ACCOUNT_JSON);
  if (isNonEmpty(env.GOOGLE_WALLET_SERVICE_ACCOUNT_JSON)) {
    if (
      serviceAccount === null ||
      serviceAccount.type !== "service_account" ||
      typeof serviceAccount.project_id !== "string" ||
      serviceAccount.project_id.trim() === "" ||
      typeof serviceAccount.client_email !== "string" ||
      !serviceAccount.client_email.includes("@") ||
      typeof serviceAccount.private_key !== "string" ||
      !serviceAccount.private_key.includes("-----BEGIN PRIVATE KEY-----") ||
      !serviceAccount.private_key.includes("-----END PRIVATE KEY-----")
    ) {
      invalidVariables.push("GOOGLE_WALLET_SERVICE_ACCOUNT_JSON");
    }
  }

  return status("google", missingVariables, invalidVariables);
}

export function getWalletConfigurationStatus(
  provider: WalletProvider,
  env: Environment = process.env,
): WalletConfigurationStatus {
  return provider === "apple"
    ? validateAppleWalletConfiguration(env)
    : validateGoogleWalletConfiguration(env);
}
