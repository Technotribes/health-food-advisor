# ST1-021 — Mobile API Integration Readiness

**Task:** ST1-021  
**Branch:** `feat/st1-021-mobile-api-integration-readiness`  
**Status:** Ready for review (mobile foundation complete; backend OpenAPI specification pending)

---

## 1. Existing Mobile Architecture Assessment

Prior to ST1-021 (following ST1-019):
- **Framework & Tooling:** Expo SDK 58 (`expo ~58.1.1`), React Native `0.88.1`, React `19.3.0`, Expo Router (`~58.0.34`), TypeScript `~6.0.3` with `"strict": true`.
- **Navigation & Screens:** File-based Expo Router under `mobile/src/app/` with a root `Stack`, 4 bottom tabs (`Home`, `Scan`, `History`, `Profile`), `product/[id]`, and `+not-found`.
- **Camera Prototype:** Preserved in `mobile/src/components/scan/CameraScanPrototype.tsx` with permission handling, loading/error handling, and ingredient validation.
- **Gaps Identified:**
  - No HTTP client (`axios`) or centralized API client module (`mobile/src/api/` did not exist).
  - No request/response interceptors, auth token attachment hook, 401 handler, timeout enforcement, or request cancellation helpers.
  - `mobile/src/config/env.ts` normalized `EXPO_PUBLIC_API_BASE_URL` without validating URL syntax/protocol or configuring request timeouts.
  - No standardized API/network error normalization (`NETWORK_UNAVAILABLE`, `TIMEOUT`, `4xx`, `5xx`, `401`, `CANCELED`, `INVALID_RESPONSE`).
  - No reusable async hook (`useAsyncState`) tying loading, empty, retry, and network-unavailable states to `AbortController`.
  - No automated mobile unit test script.

---

## 2. Changes Implemented

- Installed `axios` (`^1.13.6` / resolved in `pnpm-lock.yaml`) as a pure-JS HTTP client in `mobile/package.json` and `@types/node` as a `devDependency` for running Node's built-in test runner (`node --test`).
- Created a centralized, modular API layer under `mobile/src/api/`:
  - `client.ts`: `createApiClient`, `apiClient`, `setAuthTokenProvider`, `setUnauthorizedHandler`, `createRequestAbortController`.
  - `errors.ts`: `AppApiError`, `normalizeApiError`, `getUserFriendlyErrorMessage`.
  - `types.ts`: `ApiClientOptions`, `AuthTokenProvider`, `UnauthorizedHandler`.
  - `index.ts`: Barrel exports.
- Enhanced `mobile/src/config/env.ts` and `mobile/.env.example` with URL validation (`validateApiBaseUrl`), `configStatus` (`configured` | `unconfigured` | `invalid`), and `EXPO_PUBLIC_API_TIMEOUT_MS` (default `15000` ms).
- Added `mobile/src/hooks/useAsyncState.ts` for reusable loading, empty, error, retry, and `AbortController` cancellation state management.
- Extended `mobile/src/components/feedback/ErrorState.tsx` with optional `isNetworkError` support while remaining 100% backward compatible.
- Updated `mobile/src/app/(tabs)/profile.tsx` to display `configStatus` and `requestTimeoutMs` without exposing secrets or hardcoded URLs.
- Added `mobile/tsconfig.test.json`, `mobile/tests/api.test.ts`, and `"test"` script in `mobile/package.json`.

---

## 3. API Client Architecture

- **Centralized Factory & Singleton:** `createApiClient(options)` configures an `AxiosInstance` using `getApiConfig().apiBaseUrl` and `getApiConfig().requestTimeoutMs`, with JSON `Accept` and `Content-Type` headers. `apiClient` is exported as the shared default instance.
- **Request Interceptor:**
  - Rejects with `AppApiError('CONFIGURATION_ERROR')` if `baseURL` is missing/invalid rather than making a broken request.
  - Invokes an optional `AuthTokenProvider` (registered via `setAuthTokenProvider(...)` or `createApiClient({ getAuthToken })`) and attaches `Authorization: Bearer <token>` when present.
- **Response Interceptor:**
  - Passes successful responses through untouched (preserving OpenAPI-generated client compatibility).
  - Normalizes all rejected responses/errors via `normalizeApiError(error)` and invokes an optional `UnauthorizedHandler` on HTTP `401`.
- **Cancellation & Timeouts:** Default timeout is `15000` ms (configurable via `EXPO_PUBLIC_API_TIMEOUT_MS`). Requests accept standard `AbortSignal` (`createRequestAbortController()`).

---

## 4. Environment Configuration

- **Variables (`mobile/.env.example`):**
  - `EXPO_PUBLIC_APP_ENV`: `development` | `staging` | `production` (defaults to `development`).
  - `EXPO_PUBLIC_API_BASE_URL`: Optional `http://` or `https://` backend base URL (no trailing slash).
  - `EXPO_PUBLIC_API_TIMEOUT_MS`: Optional positive integer timeout in ms (defaults to `15000`).
- **Validation & Safety:**
  - `validateApiBaseUrl()` checks URL syntax via `new URL()` and restricts protocols to `http:` and `https:`.
  - Missing or invalid URLs never crash the app; `getApiConfig()` returns `configStatus: 'unconfigured' | 'invalid'` and `apiBaseUrl: null`, allowing the app to run safely in mock data mode.
  - No secrets, credentials, or real API URLs are committed.

---

## 5. Network Error Handling

`normalizeApiError()` in `mobile/src/api/errors.ts` maps errors into `AppApiError` with user-friendly messages and `isRetryable` flags:

| Error Category | `ApiErrorCode` | `isRetryable` | UI Behavior |
| --- | --- | --- | --- |
| No internet / `ERR_NETWORK` | `NETWORK_UNAVAILABLE` | `true` | User-friendly offline message |
| Timeout (`ECONNABORTED` / `ETIMEDOUT`) | `TIMEOUT` | `true` | User-friendly timeout message |
| Request aborted (`AbortController`) | `CANCELED` | `false` | Silent/non-error cancellation |
| HTTP `401` | `UNAUTHORIZED` | `false` | Triggers optional `onUnauthorized` + safe message |
| HTTP `403` | `FORBIDDEN` | `false` | Permission denied message |
| Other `4xx` | `CLIENT_ERROR` | `false` | Safe input/request message |
| HTTP `5xx` | `SERVER_ERROR` | `true` | Temporary service unavailable message |
| Malformed/missing status | `INVALID_RESPONSE` | `false` | Unexpected response message |
| Missing/invalid `EXPO_PUBLIC_API_BASE_URL` | `CONFIGURATION_ERROR` | `false` | Mock-mode / config notice |
| Any other thrown value | `UNKNOWN` | `false` | Generic safe message (no stack traces/secrets) |

---

## 6. Loading and Failure States

- **Existing Components Preserved:** `LoadingState`, `ErrorState`, and `EmptyState` in `mobile/src/components/feedback/` remain intact without redesigning existing screens.
- **`ErrorState` Enhancement:** Added optional `isNetworkError?: boolean` prop for dedicated offline/network-unavailable messaging.
- **`useAsyncState` Hook (`mobile/src/hooks/useAsyncState.ts`):** Provides `status` (`idle`, `loading`, `success`, `empty`, `error`), `isLoading`, `isError`, `isEmpty`, `isNetworkUnavailable`, `execute()`, `retry()`, and automatic `AbortController` cleanup on unmount.

---

## 7. OpenAPI Compatibility Assessment

- **TypeScript:** `strict: true` is enabled in `mobile/tsconfig.json`, matching OpenAPI TypeScript generator expectations (`openapi-typescript-codegen` / `openapi-generator-cli` `typescript-axios`).
- **Axios Transport:** `apiClient` is a standard `AxiosInstance` that can be passed directly to generated OpenAPI `BaseAPI` / `Configuration` constructors once an OpenAPI spec is approved.
- **Base URL & Auth:** `baseURL` and `Authorization: Bearer` headers are handled centrally by `apiClient` interceptors, so generated clients do not need hardcoded URLs or per-endpoint auth boilerplate.
- **Error Compatibility:** `AppApiError extends Error`, preserving `instanceof Error` checks while adding `code`, `statusCode`, and `isRetryable`.
- **Integration Boundary:** No OpenAPI client code, DTOs, or endpoints were generated in ST1-021 because Esha's backend OpenAPI specification is not yet available.

---

## 8. Expo Compatibility Assessment

- **Expo SDK 58 & Expo Go:** All added runtime dependencies (`axios`) are pure JavaScript with zero native modules. No `android/` or `ios/` native code changes or Android Studio builds are required.
- **Existing Prototype & Navigation:** `CameraScanPrototype.tsx`, Expo Router tabs, and `product/[id]` remain untouched in functionality.
- **Verification:** Confirmed via `npx expo-doctor` and `npx expo export --platform android`.

---

## 9. Files Changed

- **Modified:**
  - `mobile/package.json` (added `axios`, `@types/node` devDependency, and `test` script)
  - `mobile/.env.example` (added `EXPO_PUBLIC_API_TIMEOUT_MS`)
  - `mobile/.gitignore` (ignored `.test-dist/`)
  - `mobile/src/config/env.ts` (added URL validation, `configStatus`, `requestTimeoutMs`, safe `readExpoExtra`)
  - `mobile/src/components/feedback/ErrorState.tsx` (added optional `isNetworkError` prop)
  - `mobile/src/app/(tabs)/profile.tsx` (displayed `configStatus` and `requestTimeoutMs`)
  - `pnpm-lock.yaml` (updated workspace lockfile for `axios` and `@types/node`)
- **Created:**
  - `mobile/src/api/types.ts`
  - `mobile/src/api/errors.ts`
  - `mobile/src/api/client.ts`
  - `mobile/src/api/index.ts`
  - `mobile/src/hooks/useAsyncState.ts`
  - `mobile/tsconfig.test.json`
  - `mobile/tests/api.test.ts`
  - `docs/ST1-021-mobile-api-integration-readiness.md`

---

## 10. Tests Executed and Actual Results

- `npx.cmd tsc --noEmit` (in `mobile/`): **Passed** (0 errors).
- `pnpm.cmd --filter mobile test` (`tsc -p tsconfig.test.json && node --test .test-dist/tests/api.test.js`): **Passed** (`10/10` tests passing covering `validateApiBaseUrl`, `getApiConfig`, `buildApiUrl`, `normalizeApiError`, `createApiClient` config guard, auth header + 401 handler, and `AbortController` cancellation).
- `npx.cmd expo-doctor` (in `mobile/`): **19/20 checks passed**. The 1 failing check is upstream minor/patch drift on existing SDK 58 packages (`react-native-screens` `4.30.1` vs `~4.31.0`, `expo` `58.1.1` vs `~58.1.2`, `expo-router` `58.0.34` vs `~58.0.35`, `expo-status-bar` `58.0.5` vs `~58.0.6`), which were intentionally not upgraded per ST1-021 scope.
- `npx.cmd expo export --platform android --output-dir .expo-verify-dist` (in `mobile/`, temp folder removed): **Passed** (`1152` modules bundled cleanly from `src/app`).
- **ESLint:** Not configured in `mobile/` (no `eslint` package or config exists in the repository; `npx expo lint` was not added to avoid introducing unrequested lint dependencies).

---

## 11. Known Blockers and Dependencies for ST1-020

- **ST1-020 (and Stage 2 API integration) depends on:**
  1. **Backend API Endpoints & OpenAPI Specification (Esha):** Endpoint paths, request DTOs, and response schemas for authentication, scan submission, product lookup, and user health profiles are not yet published.
  2. **Auth Provider Wiring:** `setAuthTokenProvider` and `setUnauthorizedHandler` are ready, but actual token retrieval/refresh depends on the finalized Stage 1/2 auth contract.
  3. **Local/Staging Backend URL:** Developers must set `EXPO_PUBLIC_API_BASE_URL` in `mobile/.env` once the backend endpoints are ready to test live HTTP calls.

---

## 12. Remaining Work Requiring Backend / OpenAPI Specification

- Generate or bind typed API client services from the approved OpenAPI specification.
- Replace synthetic `MOCK_PRODUCTS` and `MOCK_USER_PROFILE` calls in screens with real API calls via `apiClient` and `useAsyncState`.
- Wire `setAuthTokenProvider` and `setUnauthorizedHandler` to the mobile auth/session layer.
- Run live integration tests against the running backend / staging environment.
