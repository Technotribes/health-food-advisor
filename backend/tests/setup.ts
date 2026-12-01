// Unit tests never talk to real Firebase. Mocking the config module also keeps
// firebase-admin (and its ESM-only dependencies) out of Jest's module loader.
// Override per test, e.g. `jest.mocked(auth.verifyIdToken).mockResolvedValue(...)`.
jest.mock("../src/config/firebase", () => ({
  firebaseApp: {},
  auth: { verifyIdToken: jest.fn() },
  db: { collection: jest.fn() },
}));
