import express, { type Application } from "express";
import middlewares, { errorHandler, notFound } from "../middlewares";
import routes from "../routes";

/**
 * Builds the Express app without starting a server, so tests can import it
 * and drive it directly (e.g. with supertest).
 */
export function createApp(): Application {
  const app = express();

  middlewares(app);
  routes(app);

  // Must come after the routes.
  app.use(notFound);
  app.use(errorHandler);

  return app;
}
