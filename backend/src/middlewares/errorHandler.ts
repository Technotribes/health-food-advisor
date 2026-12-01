import type { ErrorRequestHandler, RequestHandler } from "express";
import { env } from "../config/env";
import { HttpError } from "../utils/HttpError";

export const notFound: RequestHandler = (req) => {
  throw HttpError.notFound(`Route ${req.method} ${req.originalUrl} not found`);
};

// Express 5 forwards errors thrown in (async) handlers here automatically.
export const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
  if (error instanceof HttpError) {
    res.status(error.status).json({
      error: { message: error.message, ...(error.details ? { details: error.details } : {}) },
    });
    return;
  }

  // Malformed JSON body from express.json().
  if (error instanceof SyntaxError && "body" in error) {
    res.status(400).json({ error: { message: "Malformed JSON body" } });
    return;
  }

  // Firestore: document already exists (create() on an existing id).
  if ((error as { code?: unknown })?.code === 6) {
    res.status(409).json({ error: { message: "Resource already exists" } });
    return;
  }

  console.error(error);
  res.status(500).json({
    error: {
      message: "Internal server error",
      ...(env.isProduction ? {} : { details: String(error?.stack ?? error) }),
    },
  });
};
