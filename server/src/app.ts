import express from "express";
import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import cors from "cors";
import helmet from "helmet";
import morgan from "morgan";
import { rateLimit } from "express-rate-limit";
import { env } from "./config/env.js";
import { errorHandler, notFound } from "./middleware/error-handler.js";
import adminRoutes from "./routes/admin.js";
import staffRoutes from "./routes/staff.js";
import authRoutes from "./routes/auth.js";
import claimRoutes from "./routes/claims.js";
import chatRoutes from "./routes/chats.js";
import chatRoomRoutes from "./routes/chat-rooms.js";
import caseRoutes from "./routes/cases.js";
import landmarkRoutes from "./routes/landmarks.js";
import matchRoutes from "./routes/matches.js";
import handoverRoutes from "./routes/handovers.js";
import pickupRoutes from "./routes/pickups.js";
import notificationRoutes from "./routes/notifications.js";
import forumRoutes from "./routes/forum.js";
import statusRoutes from "./routes/statuses.js";
import studyGroupRoutes from "./routes/study-groups.js";
import studyTrackerRoutes from "./routes/study-tracker.js";
import reportWatchRoutes from "./routes/report-watches.js";
import reportModeration from "./routes/report-moderation.js";
import reportRoutes from "./routes/reports.js";
import profileRoutes from "./routes/profiles.js";
import accountDeletionRoutes from "./routes/account-deletions.js";
import uploadRoutes from "./routes/uploads.js";
import belongingsRoutes, { recoveryTags } from "./routes/belongings.js";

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
  const allowedOrigins = env.CLIENT_ORIGIN.split(",").map((origin) => origin.trim());

  app.disable("x-powered-by");
  app.set("trust proxy", env.TRUST_PROXY_HOPS);
  // Express derives req.ip from the socket and trusted X-Forwarded-For hops.
  // Never let a second, client-supplied RFC 7239 chain influence any limiter.
  app.use((request, _response, next) => {
    delete request.headers.forwarded;
    next();
  });
  app.use(helmet({
    crossOriginResourcePolicy: { policy: "cross-origin" },
    contentSecurityPolicy: { directives: { frameSrc: ["'self'", "https://www.openstreetmap.org"] } },
  }));
  app.use(
    cors({
      origin(origin, callback) {
        if (!origin || allowedOrigins.includes(origin)) callback(null, true);
        else callback(null, false);
      },
      credentials: true,
      exposedHeaders: ["X-Request-Id"],
    }),
  );
  app.use((request, response, next) => {
    request.id = randomUUID();
    response.setHeader("X-Request-Id", request.id);
    next();
  });
  app.use(["/api", "/ready", "/health"], (_request, response, next) => {
    response.setHeader("Cache-Control", "private, no-store");
    response.setHeader("X-Robots-Tag", "noindex, nofollow");
    next();
  });
  app.use("/api", async (_request, response, next) => {
    const issue = await availability();
    if (issue === "database") {
      response.status(503).json({ error: { code: "DATABASE_UNAVAILABLE", message: "CampusFind is waiting for its database connection." } });
    } else if (issue === "starting") {
      response.status(503).json({ error: { code: "BACKEND_STARTING", message: "CampusFind is starting. Please try again shortly." } });
    } else next();
  });
  app.use(express.json({ limit: "2mb" }));
  app.use(express.urlencoded({ extended: false, limit: "32kb" }));
  app.use(morgan((tokens, request, response) => {
    const expressRequest = request as express.Request;
    const route = expressRequest.route?.path;
    return JSON.stringify({
      event: "api_request", requestId: expressRequest.id, method: tokens.method?.(request, response),
      route: typeof route === "string" ? route : undefined, status: Number(tokens.status?.(request, response)) || undefined,
      durationMs: Number(tokens["response-time"]?.(request, response)) || 0,
    });
  }));

  const authenticationLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 100,
    // Successful session lookups and rotations should not consume the failed-attempt budget.
    skipSuccessfulRequests: true,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { error: { code: "RATE_LIMITED", message: "Too many account requests. Please try again shortly." } },
  });

  app.get("/health", (_request, response) => {
    response.json({ status: "ok", service: "campusfind-api", time: new Date().toISOString() });
  });
  app.get("/ready", async (_request, response) => {
    const reason = await availability();
    if (reason) {
      response.status(503).json({ status: "not_ready", service: "campusfind-api", reason });
      return;
    }
    response.json({ status: "ready", service: "campusfind-api" });
  });
  app.use("/api/auth", authenticationLimiter, authRoutes);
  app.use("/api/report-moderation", reportModeration);
  app.use("/api/reports", reportRoutes);
  app.use("/api/profiles", profileRoutes);
  app.use("/api/account-deletions", accountDeletionRoutes);
  app.use("/api/cases", caseRoutes);
  app.use("/api/landmarks", landmarkRoutes);
  app.use("/api/uploads", uploadRoutes);
  app.use("/api/belongings", belongingsRoutes);
  app.use("/api/recovery-tags", recoveryTags);
  app.use("/api/matches", matchRoutes);
  app.use("/api/claims", claimRoutes);
  app.use("/api/chats", chatRoutes);
  app.use("/api/chat-rooms", chatRoomRoutes);
  app.use("/api/notifications", notificationRoutes);
  app.use("/api/forum", forumRoutes);
  app.use("/api/statuses", statusRoutes);
  app.use("/api/study-groups", studyGroupRoutes);
  app.use("/api/study-tracker", studyTrackerRoutes);
  app.use("/api/report-watches", reportWatchRoutes);
  app.use("/api/handovers", handoverRoutes);
  app.use("/api/pickups", pickupRoutes);
  app.use("/api/admin", adminRoutes);
  if (env.FEATURE_STAFF_ACCESS) app.use("/api/staff", staffRoutes);
  app.use(notFound);
  app.use(errorHandler);

  return app;
}
