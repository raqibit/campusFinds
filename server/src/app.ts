import express from "express";
import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import cors from "cors";
import helmet from "helmet";
import morgan from "morgan";
import { rateLimit } from "express-rate-limit";
import { env } from "./config/env.js";
import { errorHandler, notFound } from "./lib/errors.js";
import adminRoutes from "./routes/admin.js";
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

export function createApp() {
  const app = express();
  const allowedOrigins = env.CLIENT_ORIGIN.split(",").map((origin) => origin.trim());

  app.disable("x-powered-by");
  app.set("trust proxy", env.TRUST_PROXY_HOPS);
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
    }),
  );
  app.use((request, response, next) => {
    request.id = randomUUID();
    response.setHeader("X-Request-Id", request.id);
    next();
  });
  app.use(express.json({ limit: "2mb" }));
  app.use(express.urlencoded({ extended: false, limit: "32kb" }));
  morgan.token("safe-url", (request) => request.url?.split("?", 1)[0] || "/");
  app.use(morgan(":remote-addr :method :safe-url :status :res[content-length] - :response-time ms"));

  const authenticationLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 100,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { error: { code: "RATE_LIMITED", message: "Too many account requests. Please try again shortly." } },
  });

  app.get("/health", (_request, response) => {
    response.json({ status: "ok", service: "campusfind-api", time: new Date().toISOString() });
  });
  app.get("/ready", (_request, response) => {
    if (mongoose.connection.readyState !== 1) {
      response.status(503).json({ status: "not_ready", service: "campusfind-api" });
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
  app.use(notFound);
  app.use(errorHandler);

  return app;
}
