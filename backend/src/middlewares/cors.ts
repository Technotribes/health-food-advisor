import type { RequestHandler } from "express";
import { env } from "../config/env";

const allowAnyOrigin = env.corsOrigins.includes("*");

export const cors: RequestHandler = (req, res, next) => {
  const origin = req.headers.origin;

  if (allowAnyOrigin) {
    res.setHeader("Access-Control-Allow-Origin", "*");
  } else if (origin && env.corsOrigins.includes(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
  }
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  res.setHeader("Access-Control-Max-Age", "86400");

  // Answer preflight requests here instead of letting them fall through to a 404.
  if (req.method === "OPTIONS") {
    res.sendStatus(204);
    return;
  }
  next();
};
