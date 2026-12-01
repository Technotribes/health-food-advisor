# Health Food Advisor (HFA)

Health Food Advisor helps people decide whether a food product suits them. The
mobile app scans a product (barcode or label), and the backend checks its
ingredients and nutrition against the user's dietary preferences, allergies and
health conditions, then returns a recommendation.

## Repository layout

```
backend/            Node.js + Express + TypeScript API (Firebase Admin / Firestore)
mobile/             React Native app (TypeScript, React Navigation, Redux Toolkit)
docs/               Project documentation (e.g. database schema)
tests/              Cross-project / end-to-end tests
.github/workflows/  CI pipelines
```

This is a pnpm workspace: `backend` and `mobile` are separate packages that
share one lockfile.

## Requirements

- Node.js 22.9 or newer (required by `firebase-admin` 14)
- pnpm 10 or newer
- A Firebase project, or the Firebase emulators for local work

## Getting started

```bash
pnpm install
```

### Backend

```bash
cd backend
cp .env.example .env   # then fill in the values
pnpm dev               # start with auto-reload on http://localhost:3000
```

Check it is running: `GET http://localhost:3000/health` returns `{ "status": "ok" }`.

| Command               | What it does                               |
| --------------------- | ------------------------------------------ |
| `pnpm dev`            | Run the API from source with auto-reload   |
| `pnpm build`          | Compile TypeScript into `dist/`            |
| `pnpm start`          | Run the compiled server from `dist/`       |
| `pnpm typecheck`      | Type-check without emitting (`tsc --noEmit`) |
| `pnpm test`           | Run the Jest test suite                    |
| `pnpm test:coverage`  | Run the tests with a coverage report       |

`npm run <script>` works the same way.

**Firebase credentials:** set `GOOGLE_APPLICATION_CREDENTIALS` in `backend/.env`
to the path of a service-account key file. Never commit the key: `.gitignore`
already excludes `.env` files and service-account JSON files. To use the local
emulators instead, set `FIRESTORE_EMULATOR_HOST` and
`FIREBASE_AUTH_EMULATOR_HOST` (see `backend/.env.example`).

#### Backend structure

```
backend/src/
  index.ts          Entry point: starts the HTTP server, handles shutdown
  bootstrap/app.ts  Builds the Express app (middlewares, routes, error handling)
  config/           Environment variables and Firebase Admin initialisation
  middlewares/      CORS, Firebase auth (requireAuth), request validation, errors
  models/           BaseModel: typed Firestore collection helper to extend per collection
  routes/           Route registration (/health, and feature routes under /api/v1)
  utils/            Shared helpers (HttpError)
backend/tests/      Jest tests (Firebase is mocked in tests/setup.ts)
```

### Mobile

See `mobile/` once the React Native project is initialised.

## Team

| Role                 | Name        |
| -------------------- | ----------- |
| Technical Consultant | Mohan Kumar |
| Developer (backend)  | Esha Rajput |
| Developer (mobile)   | Ananya Jain |
