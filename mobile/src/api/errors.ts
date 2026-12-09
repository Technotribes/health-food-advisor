import axios from 'axios';

export type ApiErrorCode =
  | 'NETWORK_UNAVAILABLE'
  | 'TIMEOUT'
  | 'CANCELED'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'CLIENT_ERROR'
  | 'SERVER_ERROR'
  | 'INVALID_RESPONSE'
  | 'CONFIGURATION_ERROR'
  | 'UNKNOWN';

export interface AppApiErrorOptions {
  code: ApiErrorCode;
  message: string;
  statusCode?: number;
  isRetryable?: boolean;
}

/**
 * Normalized, UI-safe error class for mobile API requests.
 * Never exposes stack traces, tokens, or internal server details.
 */
export class AppApiError extends Error {
  public readonly code: ApiErrorCode;
  public readonly statusCode?: number;
  public readonly isRetryable: boolean;

  constructor(options: AppApiErrorOptions) {
    super(options.message);
    this.name = 'AppApiError';
    this.code = options.code;
    this.statusCode = options.statusCode;
    this.isRetryable = options.isRetryable ?? false;
  }
}

const DEFAULT_MESSAGES: Record<ApiErrorCode, string> = {
  NETWORK_UNAVAILABLE:
    'No internet connection. Please check your network and try again.',
  TIMEOUT: 'The request timed out. Please try again.',
  CANCELED: 'The request was canceled.',
  UNAUTHORIZED: 'Your session has expired. Please sign in again.',
  FORBIDDEN: 'You do not have permission to perform this action.',
  CLIENT_ERROR: 'The request could not be processed. Please check your input.',
  SERVER_ERROR:
    'The service is temporarily unavailable. Please try again shortly.',
  INVALID_RESPONSE: 'Received an unexpected response from the server.',
  CONFIGURATION_ERROR:
    'API base URL is not configured or invalid. Running in mock data mode.',
  UNKNOWN: 'An unexpected error occurred. Please try again.',
};

interface AxiosLikeError {
  isAxiosError?: boolean;
  code?: string;
  name?: string;
  message?: string;
  response?: {
    status?: number;
    data?: unknown;
  };
}

function isAxiosLikeError(error: unknown): error is AxiosLikeError {
  return (
    axios.isAxiosError(error) ||
    (typeof error === 'object' &&
      error !== null &&
      ((error as AxiosLikeError).isAxiosError === true ||
        'response' in error ||
        'code' in error))
  );
}

/**
 * Converts Axios, cancellation, configuration, or unknown errors into a
 * consistent, user-friendly `AppApiError`.
 */
export function normalizeApiError(error: unknown): AppApiError {
  if (error instanceof AppApiError) {
    return error;
  }

  if (
    axios.isCancel(error) ||
    (typeof error === 'object' &&
      error !== null &&
      ((error as AxiosLikeError).code === 'ERR_CANCELED' ||
        (error as AxiosLikeError).name === 'AbortError' ||
        (error as AxiosLikeError).name === 'CanceledError'))
  ) {
    return new AppApiError({
      code: 'CANCELED',
      message: DEFAULT_MESSAGES.CANCELED,
      isRetryable: false,
    });
  }

  if (isAxiosLikeError(error)) {
    const rawCode = error.code ?? '';
    const rawMessage = typeof error.message === 'string' ? error.message : '';

    if (
      rawCode === 'ECONNABORTED' ||
      rawCode === 'ETIMEDOUT' ||
      /timeout/i.test(rawMessage)
    ) {
      return new AppApiError({
        code: 'TIMEOUT',
        message: DEFAULT_MESSAGES.TIMEOUT,
        isRetryable: true,
      });
    }

    if (!error.response) {
      return new AppApiError({
        code: 'NETWORK_UNAVAILABLE',
        message: DEFAULT_MESSAGES.NETWORK_UNAVAILABLE,
        isRetryable: true,
      });
    }

    const status = error.response.status;

    if (typeof status !== 'number') {
      return new AppApiError({
        code: 'INVALID_RESPONSE',
        message: DEFAULT_MESSAGES.INVALID_RESPONSE,
        isRetryable: false,
      });
    }

    if (status === 401) {
      return new AppApiError({
        code: 'UNAUTHORIZED',
        message: DEFAULT_MESSAGES.UNAUTHORIZED,
        statusCode: status,
        isRetryable: false,
      });
    }

    if (status === 403) {
      return new AppApiError({
        code: 'FORBIDDEN',
        message: DEFAULT_MESSAGES.FORBIDDEN,
        statusCode: status,
        isRetryable: false,
      });
    }

    if (status >= 400 && status < 500) {
      return new AppApiError({
        code: 'CLIENT_ERROR',
        message: DEFAULT_MESSAGES.CLIENT_ERROR,
        statusCode: status,
        isRetryable: false,
      });
    }

    if (status >= 500 && status < 600) {
      return new AppApiError({
        code: 'SERVER_ERROR',
        message: DEFAULT_MESSAGES.SERVER_ERROR,
        statusCode: status,
        isRetryable: true,
      });
    }

    return new AppApiError({
      code: 'INVALID_RESPONSE',
      message: DEFAULT_MESSAGES.INVALID_RESPONSE,
      statusCode: status,
      isRetryable: false,
    });
  }

  return new AppApiError({
    code: 'UNKNOWN',
    message: DEFAULT_MESSAGES.UNKNOWN,
    isRetryable: false,
  });
}

export function getUserFriendlyErrorMessage(error: unknown): string {
  return normalizeApiError(error).message;
}
