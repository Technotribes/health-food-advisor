import type { RequestHandler } from "express";
import { z } from "zod";
import { HttpError } from "../utils/HttpError";

type Source = "body" | "query" | "params";

/**
 * Validates `req[source]` against a zod schema. The parsed (trimmed,
 * defaulted, coerced) value is stored on `res.locals[source]`, because
 * `req.query` is read-only in Express 5.
 */
export const validate =
  (schema: z.ZodType, source: Source = "body"): RequestHandler =>
  (req, res, next) => {
    const result = schema.safeParse(req[source] ?? {});
    if (!result.success) {
      throw HttpError.badRequest("Validation failed", z.flattenError(result.error));
    }
    res.locals[source] = result.data;
    next();
  };
