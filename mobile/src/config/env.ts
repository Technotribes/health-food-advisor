export type AppEnvironment = 'development' | 'staging' | 'production';
export type ApiConfigStatus = 'configured' | 'unconfigured' | 'invalid';

function readExpoExtra(): Record<string, unknown> | undefined {
  try {
    const mod = require('expo-constants') as {
      default?: { expoConfig?: { extra?: Record<string, unknown> } };
      expoConfig?: { extra?: Record<string, unknown> };
    };
    return mod?.default?.expoConfig?.extra ?? mod?.expoConfig?.extra;
  } catch {
    return undefined;
  }
}

export interface ApiConfig {
  appEnv: AppEnvironment;
  apiBaseUrl: string | null;
  isApiConfigured: boolean;
  configStatus: ApiConfigStatus;
  configError: string | null;
  requestTimeoutMs: number;
}

const VALID_ENVIRONMENTS: readonly AppEnvironment[] = [
  'development',
  'staging',
  'production',
];

const DEFAULT_TIMEOUT_MS = 15_000;

function normalizeEnv(rawEnv: unknown): AppEnvironment {
  if (typeof rawEnv === 'string') {
    const trimmed = rawEnv.trim().toLowerCase();
    if ((VALID_ENVIRONMENTS as readonly string[]).includes(trimmed)) {
      return trimmed as AppEnvironment;
    }
  }
  return 'development';
}

export function validateApiBaseUrl(rawUrl: unknown): {
  status: ApiConfigStatus;
  normalizedUrl: string | null;
  error: string | null;
} {
  if (typeof rawUrl !== 'string') {
    return { status: 'unconfigured', normalizedUrl: null, error: null };
  }

  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  if (trimmed.length === 0) {
    return { status: 'unconfigured', normalizedUrl: null, error: null };
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return {
        status: 'invalid',
        normalizedUrl: null,
        error: 'EXPO_PUBLIC_API_BASE_URL must use http or https.',
      };
    }
    return {
      status: 'configured',
      normalizedUrl: trimmed,
      error: null,
    };
  } catch {
    return {
      status: 'invalid',
      normalizedUrl: null,
      error: 'EXPO_PUBLIC_API_BASE_URL is not a valid URL.',
    };
  }
}

function normalizeTimeoutMs(rawTimeout: unknown): number {
  if (typeof rawTimeout === 'number' && Number.isFinite(rawTimeout) && rawTimeout > 0) {
    return Math.floor(rawTimeout);
  }
  if (typeof rawTimeout === 'string' && rawTimeout.trim().length > 0) {
    const parsed = Number(rawTimeout.trim());
    if (Number.isFinite(parsed) && parsed > 0) {
      return Math.floor(parsed);
    }
  }
  return DEFAULT_TIMEOUT_MS;
}

/**
 * Reads and validates environment-specific configuration from Expo public env variables
 * or app config extras without hardcoding URLs, credentials, or secrets.
 */
export function getApiConfig(): ApiConfig {
  const extra = readExpoExtra();

  const rawEnv =
    process.env.EXPO_PUBLIC_APP_ENV ??
    extra?.appEnv ??
    'development';

  const rawBaseUrl =
    process.env.EXPO_PUBLIC_API_BASE_URL ??
    extra?.apiBaseUrl;

  const rawTimeout =
    process.env.EXPO_PUBLIC_API_TIMEOUT_MS ??
    extra?.apiTimeoutMs;

  const validated = validateApiBaseUrl(rawBaseUrl);

  return {
    appEnv: normalizeEnv(rawEnv),
    apiBaseUrl: validated.normalizedUrl,
    isApiConfigured: validated.status === 'configured',
    configStatus: validated.status,
    configError: validated.error,
    requestTimeoutMs: normalizeTimeoutMs(rawTimeout),
  };
}

/**
 * Builds a full API endpoint URL when `EXPO_PUBLIC_API_BASE_URL` is valid and configured.
 * Returns null when running in offline/mock mode or when configuration is invalid.
 */
export function buildApiUrl(path: string): string | null {
  const { apiBaseUrl } = getApiConfig();
  if (!apiBaseUrl) {
    return null;
  }
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return `${apiBaseUrl}${normalizedPath}`;
}
