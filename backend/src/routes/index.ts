import { Router, type Application } from "express";
import healthRoutes from "./health.routes";

/** Feature routers get mounted here, e.g. `api.use("/products", productRoutes)`. */
const api = Router();

/** Mounts every route on the app. */
export default function routes(app: Application): Application {
  app.use("/health", healthRoutes);
  app.use("/api/v1", api);
  return app;
}
