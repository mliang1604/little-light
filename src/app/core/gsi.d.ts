/** Minimal ambient declarations for Google Identity Services (gsi/client). */
declare namespace google.accounts.oauth2 {
  interface TokenResponse {
    readonly access_token?: string;
    readonly expires_in?: number;
    readonly error?: string;
    readonly error_description?: string;
  }

  interface TokenClientConfig {
    readonly client_id: string;
    readonly scope: string;
    readonly callback: (response: TokenResponse) => void;
    readonly error_callback?: (error: { readonly type?: string; readonly message?: string }) => void;
  }

  interface OverridableTokenClientConfig {
    readonly prompt?: '' | 'consent' | 'none' | 'select_account';
  }

  interface TokenClient {
    requestAccessToken(config?: OverridableTokenClientConfig): void;
  }

  function initTokenClient(config: TokenClientConfig): TokenClient;
  function revoke(accessToken: string, callback?: () => void): void;
}
