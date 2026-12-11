import "server-only";

import { validateAppleWalletConfiguration } from "./config";
import type {
  WalletAdapter,
  WalletConfigurationStatus,
  WalletOperationResponse,
  WalletPassRequest,
} from "./types";

export class AppleWalletAdapter implements WalletAdapter {
  readonly provider = "apple" as const;

  private readonly configuration: WalletConfigurationStatus;

  constructor(env: Record<string, string | undefined> = process.env) {
    this.configuration = validateAppleWalletConfiguration(env);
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
        message: "Apple Wallet no está configurado para este entorno.",
      };
    }

    return {
      provider: this.provider,
      status: "unsupported",
      code: "WALLET_ISSUANCE_NOT_IMPLEMENTED",
      message: "La emisión de pases de Apple Wallet requiere conectar un firmador server-side aprobado.",
    };
  }
}
