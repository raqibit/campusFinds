import { validateInputShape } from "./middleware/input-shape.js";
import express from "express";
import { rateLimit } from "express-rate-limit";
import mongoose from "mongoose";
import { configureHttp } from "./middleware/http.js";
import { errorHandler, notFound } from "./middleware/error-handler.js";
import { mountApiRoutes } from "./routes/index.js";

export function readinessIssue(started: boolean, databaseState: number) {
  // Mongoose reports connecting (2) on initial startup and during later reconnects.
  if (!started && databaseState === 2) return "starting";
  if (databaseState !== 1) return "database";
  return started ? null : "starting";
}

export function createApp({ started = () => true, workspaceReady }: {
  started?: () => boolean;
  workspaceReady?: () => Promise<boolean>;
} = {}) {
  const app = express();
  async function availability() {
    const issue = readinessIssue(started(), mongoose.connection.readyState);
    if (issue || !workspaceReady) return issue;
    return await workspaceReady() ? null : "database";
  }

  configureHttp(app);
  app.get("/health", (_request, response) => {
    response.json({ status: "ok", service: "campusfind-api", time: new Date().toISOString() });
  });
  app.get(["/ready", "/api/ready"], async (_request, response) => {
    const reason = await availability();
    if (reason) {
      response.set("Retry-After", "2").status(503).json({ status: "not_ready", service: "campusfind-api", reason });
      return;
    }
    response.json({ status: "ready", service: "campusfind-api" });
  });

  app.use("/api", async (_request, response, next) => {
    const issue = await availability();
    if (issue === "database") {
      response.set("Retry-After", "2").status(503).json({ error: { code: "DATABASE_UNAVAILABLE", message: "CampusFind is waiting for its database connection." } });
    } else if (issue === "starting") {
      response.status(503).json({ error: { code: "BACKEND_STARTING", message: "CampusFind is starting. Please try again shortly." } });
    } else next();
  });

  const authenticationLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 100,
    // Successful session lookups and rotations should not consume the failed-attempt budget.
    skipSuccessfulRequests: true,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { error: { code: "RATE_LIMITED", message: "Too many account requests. Please try again shortly." } },
  });
  app.use("/api/auth", authenticationLimiter, express.json({ limit: "32kb" }));
  app.use("/api", express.json({ limit: "2mb" }), express.urlencoded({ extended: false, limit: "32kb", parameterLimit: 100 }));
  app.use("/api", validateInputShape);
  mountApiRoutes(app);
  app.use(notFound);
  app.use(errorHandler);

  return app;
}
