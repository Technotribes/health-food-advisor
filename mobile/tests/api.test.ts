import test from 'node:test';
import assert from 'node:assert/strict';
import type { AxiosAdapter, InternalAxiosRequestConfig } from 'axios';
import { AppApiError, createApiClient, normalizeApiError } from '../src/api';
import {
  buildApiUrl,
  getApiConfig,
  validateApiBaseUrl,
} from '../src/config/env';

test('validateApiBaseUrl handles unconfigured, invalid, and valid URLs', () => {
  assert.deepEqual(validateApiBaseUrl(undefined), {
    status: 'unconfigured',
    normalizedUrl: null,
    error: null,
  });

  assert.deepEqual(validateApiBaseUrl('   '), {
    status: 'unconfigured',
    normalizedUrl: null,
    error: null,
  });

  const badProtocol = validateApiBaseUrl('ftp://example.invalid');
  assert.equal(badProtocol.status, 'invalid');
  assert.equal(badProtocol.normalizedUrl, null);
  assert.ok(badProtocol.error);

  const malformed = validateApiBaseUrl('not-a-valid-url');
  assert.equal(malformed.status, 'invalid');
  assert.equal(malformed.normalizedUrl, null);
  assert.ok(malformed.error);

  assert.deepEqual(validateApiBaseUrl('https://api.example.invalid///'), {
    status: 'configured',
    normalizedUrl: 'https://api.example.invalid',
    error: null,
  });
});

test('getApiConfig and buildApiUrl handle missing and configured env safely', () => {
  const prevUrl = process.env.EXPO_PUBLIC_API_BASE_URL;
  const prevTimeout = process.env.EXPO_PUBLIC_API_TIMEOUT_MS;
  delete process.env.EXPO_PUBLIC_API_BASE_URL;
  delete process.env.EXPO_PUBLIC_API_TIMEOUT_MS;

  try {
    const unconfigured = getApiConfig();
    assert.equal(unconfigured.configStatus, 'unconfigured');
    assert.equal(unconfigured.isApiConfigured, false);
    assert.equal(unconfigured.requestTimeoutMs, 15000);
    assert.equal(buildApiUrl('/test'), null);

    process.env.EXPO_PUBLIC_API_BASE_URL = 'http://localhost:3000/';
    process.env.EXPO_PUBLIC_API_TIMEOUT_MS = '8000';
    const configured = getApiConfig();
    assert.equal(configured.configStatus, 'configured');
    assert.equal(configured.isApiConfigured, true);
    assert.equal(configured.requestTimeoutMs, 8000);
    assert.equal(buildApiUrl('health'), 'http://localhost:3000/health');
  } finally {
    if (prevUrl !== undefined) {
      process.env.EXPO_PUBLIC_API_BASE_URL = prevUrl;
    } else {
      delete process.env.EXPO_PUBLIC_API_BASE_URL;
    }
    if (prevTimeout !== undefined) {
      process.env.EXPO_PUBLIC_API_TIMEOUT_MS = prevTimeout;
    } else {
      delete process.env.EXPO_PUBLIC_API_TIMEOUT_MS;
    }
  }
});

test('normalizeApiError maps network unavailable errors', () => {
  const err = normalizeApiError({
    isAxiosError: true,
    code: 'ERR_NETWORK',
    message: 'Network Error',
  });

  assert.equal(err instanceof AppApiError, true);
  assert.equal(err.code, 'NETWORK_UNAVAILABLE');
  assert.equal(err.isRetryable, true);
  assert.match(err.message, /No internet connection/i);
});

test('normalizeApiError maps timeout errors', () => {
  const err = normalizeApiError({
    isAxiosError: true,
    code: 'ECONNABORTED',
    message: 'timeout of 15000ms exceeded',
  });

  assert.equal(err.code, 'TIMEOUT');
  assert.equal(err.isRetryable, true);
  assert.match(err.message, /timed out/i);
});

test('normalizeApiError maps canceled requests', () => {
  const err = normalizeApiError({
    isAxiosError: true,
    code: 'ERR_CANCELED',
    name: 'CanceledError',
    message: 'canceled',
  });

  assert.equal(err.code, 'CANCELED');
  assert.equal(err.isRetryable, false);
});

test('normalizeApiError maps 401, 403, 4xx, and 5xx responses', () => {
  const unauth = normalizeApiError({
    isAxiosError: true,
    response: { status: 401, data: { secret: 'internal' } },
  });
  assert.equal(unauth.code, 'UNAUTHORIZED');
  assert.equal(unauth.statusCode, 401);
  assert.equal(unauth.isRetryable, false);

  const forbidden = normalizeApiError({
    isAxiosError: true,
    response: { status: 403 },
  });
  assert.equal(forbidden.code, 'FORBIDDEN');
  assert.equal(forbidden.statusCode, 403);

  const clientErr = normalizeApiError({
    isAxiosError: true,
    response: { status: 422 },
  });
  assert.equal(clientErr.code, 'CLIENT_ERROR');
  assert.equal(clientErr.statusCode, 422);
  assert.equal(clientErr.isRetryable, false);

  const serverErr = normalizeApiError({
    isAxiosError: true,
    response: { status: 503 },
  });
  assert.equal(serverErr.code, 'SERVER_ERROR');
  assert.equal(serverErr.statusCode, 503);
  assert.equal(serverErr.isRetryable, true);
});

test('normalizeApiError maps unexpected non-Axios errors safely', () => {
  const err = normalizeApiError(new Error('sensitive internal stack detail'));
  assert.equal(err.code, 'UNKNOWN');
  assert.equal(err.isRetryable, false);
  assert.doesNotMatch(err.message, /sensitive internal stack detail/);
});

test('createApiClient rejects with CONFIGURATION_ERROR when baseURL is missing', async () => {
  const prev = process.env.EXPO_PUBLIC_API_BASE_URL;
  delete process.env.EXPO_PUBLIC_API_BASE_URL;

  try {
    const client = createApiClient();
    await assert.rejects(
      () => client.get('/health-check-placeholder'),
      (err: unknown) =>
        err instanceof AppApiError && err.code === 'CONFIGURATION_ERROR'
    );
  } finally {
    if (prev !== undefined) {
      process.env.EXPO_PUBLIC_API_BASE_URL = prev;
    }
  }
});

test('createApiClient attaches Bearer token and handles 401 via onUnauthorized', async () => {
  let seenAuthHeader: unknown;
  let unauthorizedCalled = false;

  const mockAdapter: AxiosAdapter = async (
    config: InternalAxiosRequestConfig
  ) => {
    seenAuthHeader = config.headers.Authorization;
    throw {
      isAxiosError: true,
      response: { status: 401, data: {} },
    };
  };

  const client = createApiClient({
    baseURL: 'https://example.invalid',
    timeoutMs: 5000,
    getAuthToken: async () => 'test-token-123',
    onUnauthorized: () => {
      unauthorizedCalled = true;
    },
  });

  await assert.rejects(
    () => client.get('/protected', { adapter: mockAdapter }),
    (err: unknown) =>
      err instanceof AppApiError &&
      err.code === 'UNAUTHORIZED' &&
      err.statusCode === 401
  );

  assert.equal(seenAuthHeader, 'Bearer test-token-123');
  assert.equal(unauthorizedCalled, true);
});

test('createApiClient supports AbortController cancellation', async () => {
  const controller = new AbortController();
  controller.abort();

  const mockAdapter: AxiosAdapter = async (config) => {
    if (config.signal?.aborted) {
      throw {
        isAxiosError: true,
        code: 'ERR_CANCELED',
        name: 'CanceledError',
        message: 'canceled',
      };
    }
    return {
      data: { ok: true },
      status: 200,
      statusText: 'OK',
      headers: {},
      config,
    };
  };

  const client = createApiClient({
    baseURL: 'https://example.invalid',
  });

  await assert.rejects(
    () =>
      client.get('/cancellable', {
        signal: controller.signal,
        adapter: mockAdapter,
      }),
    (err: unknown) => err instanceof AppApiError && err.code === 'CANCELED'
  );
});
