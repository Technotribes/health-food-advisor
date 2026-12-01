import { applicationDefault, getApps, initializeApp, type AppOptions } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { env } from "./env";

// Credentials come from GOOGLE_APPLICATION_CREDENTIALS locally and from the
// attached service account on Firebase / Google Cloud. When the emulators are
// running (FIRESTORE_EMULATOR_HOST / FIREBASE_AUTH_EMULATOR_HOST) the SDK talks
// to them automatically.
const options: AppOptions = { credential: applicationDefault() };
if (env.firebaseProjectId) {
  options.projectId = env.firebaseProjectId;
}

const isFirstInit = getApps().length === 0;

export const firebaseApp = getApps()[0] ?? initializeApp(options);
export const auth = getAuth(firebaseApp);
export const db = getFirestore(firebaseApp);

// settings() may only be called once, before any other Firestore call.
if (isFirstInit) {
  // Optional model fields that are `undefined` are dropped instead of throwing.
  db.settings({ ignoreUndefinedProperties: true });
}
