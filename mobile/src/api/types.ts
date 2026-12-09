export type AuthTokenProvider = () => Promise<string | null> | string | null;

export type UnauthorizedHandler = () => Promise<void> | void;

export interface ApiClientOptions {
  baseURL?: string;
  timeoutMs?: number;
  getAuthToken?: AuthTokenProvider;
  onUnauthorized?: UnauthorizedHandler;
}
