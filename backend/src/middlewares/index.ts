import express, { type Application } from "express";
import { cors } from "./cors";

export { requireAuth } from "./auth";
export { errorHandler, notFound } from "./errorHandler";
export { validate } from "./validate";

/** Global middlewares that run before every route. */
export default function middlewares(app: Application): Application {
  app.disable("x-powered-by");
  app.use(cors);
  app.use(express.json({ limit: "1mb" }));
  return app;
}
