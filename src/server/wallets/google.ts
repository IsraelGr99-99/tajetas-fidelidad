import "server-only";

import { validateGoogleWalletConfiguration } from "./config";
import type {
  WalletAdapter,
  WalletConfigurationStatus,
  WalletOperationResponse,
  WalletPassRequest,
} from "./types";

export class GoogleWalletAdapter implements WalletAdapter {
  readonly provider = "google" as const;

  private readonly configuration: WalletConfigurationStatus;

  constructor(env: Record<string, string | undefined> = process.env) {
    this.configuration = validateGoogleWalletConfiguration(env);
  }

  getConfigurationStatus(): WalletConfigurationStatus {
    return this.configuration;
  }

  async issuePass(_request: WalletPassRequest): Promise<WalletOperationResponse> {
    if (this.configuration.state !== "configured") {
      return {
        provider: this.provider,
        status: "not_configured",
        code: "WALLET_NOT_CONFIGURED",
        message: "Google Wallet no está configurado para este entorno.",
      };
    }

    return {
      provider: this.provider,
      status: "unsupported",
      code: "WALLET_ISSUANCE_NOT_IMPLEMENTED",
      message: "La emisión de pases de Google Wallet requiere conectar la API server-side aprobada.",
    };
  }
}
