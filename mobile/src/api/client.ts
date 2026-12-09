import axios, {
  type AxiosInstance,
  type AxiosResponse,
  type InternalAxiosRequestConfig,
} from 'axios';
import { getApiConfig } from '../config/env';
import { AppApiError, normalizeApiError } from './errors';
import type {
  ApiClientOptions,
  AuthTokenProvider,
  UnauthorizedHandler,
} from './types';

let registeredTokenProvider: AuthTokenProvider | null = null;
let registeredUnauthorizedHandler: UnauthorizedHandler | null = null;

/**
 * Registers a future auth token provider (e.g., Stage 2 session/auth storage)
 * without coupling the API client to UI or auth implementation details.
 */
export function setAuthTokenProvider(provider: AuthTokenProvider | null): void {
  registeredTokenProvider = provider;
}

/**
 * Registers a callback invoked when the API returns HTTP 401 Unauthorized.
 */
export function setUnauthorizedHandler(
  handler: UnauthorizedHandler | null
): void {
  registeredUnauthorizedHandler = handler;
}

/**
 * Creates a configured Axios instance with centralized base URL resolution,
 * timeouts, auth token attachment, and normalized error handling.
 * Compatible with future OpenAPI-generated Axios clients.
 */
export function createApiClient(options: ApiClientOptions = {}): AxiosInstance {
  const envConfig = getApiConfig();

  const instance = axios.create({
    baseURL: options.baseURL ?? envConfig.apiBaseUrl ?? undefined,
    timeout: options.timeoutMs ?? envConfig.requestTimeoutMs,
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
  });

  instance.interceptors.request.use(
    async (config: InternalAxiosRequestConfig) => {
      const runtimeBaseUrl = config.baseURL ?? getApiConfig().apiBaseUrl;
      if (!runtimeBaseUrl) {
        throw new AppApiError({
          code: 'CONFIGURATION_ERROR',
          message:
            'API base URL is not configured or invalid. Running in mock data mode.',
          isRetryable: false,
        });
      }
      config.baseURL = runtimeBaseUrl;

      const tokenProvider = options.getAuthToken ?? registeredTokenProvider;
      if (tokenProvider) {
        const token = await tokenProvider();
        if (token && token.trim().length > 0) {
          config.headers.Authorization = `Bearer ${token.trim()}`;
        }
      }

      return config;
    }
  );

  instance.interceptors.response.use(
    (response: AxiosResponse) => response,
    async (error: unknown) => {
      const normalized = normalizeApiError(error);

      if (normalized.code === 'UNAUTHORIZED') {
        const unauthorizedHandler =
          options.onUnauthorized ?? registeredUnauthorizedHandler;
        if (unauthorizedHandler) {
          await unauthorizedHandler();
        }
      }

      return Promise.reject(normalized);
    }
  );

  return instance;
}

/**
 * Shared API client instance for the mobile application and future
 * OpenAPI-generated service classes.
 */
export const apiClient: AxiosInstance = createApiClient();

/**
 * Helper to create an AbortController for cancelling in-flight requests
 * on screen unmount or re-fetch.
 */
export function createRequestAbortController(): AbortController {
  return new AbortController();
}
