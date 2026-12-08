import Constants from 'expo-constants';

export type AppEnvironment = 'development' | 'staging' | 'production';

export interface ApiConfig {
  appEnv: AppEnvironment;
  apiBaseUrl: string | null;
  isApiConfigured: boolean;
}

const VALID_ENVIRONMENTS: readonly AppEnvironment[] = [
  'development',
  'staging',
  'production',
];

function normalizeEnv(rawEnv: unknown): AppEnvironment {
  if (typeof rawEnv === 'string') {
    const trimmed = rawEnv.trim().toLowerCase();
    if ((VALID_ENVIRONMENTS as readonly string[]).includes(trimmed)) {
      return trimmed as AppEnvironment;
    }
  }
  return 'development';
}

function normalizeBaseUrl(rawUrl: unknown): string | null {
  if (typeof rawUrl !== 'string') {
    return null;
  }
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Reads environment-specific configuration from Expo public env variables
 * or app config extras without hardcoding URLs, credentials, or secrets.
 */
export function getApiConfig(): ApiConfig {
  const extra = Constants.expoConfig?.extra as
    | Record<string, unknown>
    | undefined;

  const rawEnv =
    process.env.EXPO_PUBLIC_APP_ENV ??
    extra?.appEnv ??
    'development';

  const rawBaseUrl =
    process.env.EXPO_PUBLIC_API_BASE_URL ??
    extra?.apiBaseUrl;

  const apiBaseUrl = normalizeBaseUrl(rawBaseUrl);

  return {
    appEnv: normalizeEnv(rawEnv),
    apiBaseUrl,
    isApiConfigured: apiBaseUrl !== null,
  };
}

/**
 * Builds a full API endpoint URL when `EXPO_PUBLIC_API_BASE_URL` is configured.
 * Returns null when running in offline/mock mode without a configured base URL.
 */
export function buildApiUrl(path: string): string | null {
  const { apiBaseUrl } = getApiConfig();
  if (!apiBaseUrl) {
    return null;
  }
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return `${apiBaseUrl}${normalizedPath}`;
}
