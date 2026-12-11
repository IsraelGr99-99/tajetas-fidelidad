import "server-only";

import { AppleWalletAdapter } from "./apple";
import { getWalletConfigurationStatus } from "./config";
import { GoogleWalletAdapter } from "./google";
import type { WalletAdapter, WalletProvider } from "./types";

export * from "./config";
export * from "./types";
export { AppleWalletAdapter } from "./apple";
export { GoogleWalletAdapter } from "./google";

export function createWalletAdapter(
  provider: WalletProvider,
  env: Record<string, string | undefined> = process.env,
): WalletAdapter {
  return provider === "apple"
    ? new AppleWalletAdapter(env)
    : new GoogleWalletAdapter(env);
}

export function getWalletStatuses(
  env: Record<string, string | undefined> = process.env,
) {
  return {
    apple: getWalletConfigurationStatus("apple", env),
    google: getWalletConfigurationStatus("google", env),
  };
}
