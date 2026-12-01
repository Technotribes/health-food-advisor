import type { RequestHandler } from "express";
import { auth } from "../config/firebase";
import { HttpError } from "../utils/HttpError";

/**
 * Verifies the Firebase ID token in `Authorization: Bearer <token>` and puts
 * the decoded token on `req.user`.
 */
export const requireAuth: RequestHandler = async (req, _res, next) => {
  const [scheme, token] = (req.headers.authorization ?? "").split(" ");
  if (scheme !== "Bearer" || !token) {
    throw HttpError.unauthorized("Missing bearer token");
  }

  try {
    req.user = await auth.verifyIdToken(token);
  } catch {
    throw HttpError.unauthorized("Invalid or expired token");
  }
  next();
};
