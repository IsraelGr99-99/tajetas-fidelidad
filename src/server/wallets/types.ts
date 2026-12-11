export type WalletProvider = "apple" | "google";

export type WalletConfigurationState =
  | "configured"
  | "not_configured"
  | "invalid_configuration";

export type WalletConfigurationReason =
  | "ready"
  | "missing_credentials"
  | "invalid_credentials";

export type WalletConfigurationStatus = {
  provider: WalletProvider;
  state: WalletConfigurationState;
  reason: WalletConfigurationReason;
  /** Environment variable names only; values and credential material are never returned. */
  missingVariables: readonly string[];
  invalidVariables: readonly string[];
};

export type WalletPassRequest = {
  /** Stable identifier owned by the application; never use an email or phone number. */
  memberId: string;
  businessId: string;
  serialNumber: string;
};

export type WalletOperationResponse = {
  provider: WalletProvider;
  status: "not_configured" | "unsupported";
  code: "WALLET_NOT_CONFIGURED" | "WALLET_ISSUANCE_NOT_IMPLEMENTED";
  message: string;
};

export interface WalletAdapter {
  readonly provider: WalletProvider;

  getConfigurationStatus(): WalletConfigurationStatus;

  /**
   * This method intentionally does not return a pass, URL, token, or JWT.
   * A concrete signer/API client must be added before issuance is enabled.
   */
  issuePass(request: WalletPassRequest): Promise<WalletOperationResponse>;
}
