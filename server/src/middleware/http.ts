import { requestHealth } from "../services/request-health.js";
import type express from "express";
import { randomUUID } from "node:crypto";
import cors from "cors";
import helmet from "helmet";
import morgan from "morgan";
import { env } from "../config/env.js";

// Install before availability and parsing so early failures have the same safe
// correlation ID. Never log raw paths, query strings, credentials or bodies.
export function configureHttp(app: express.Express) {
  const allowedOrigins = env.CLIENT_ORIGIN.split(",").map(origin => origin.trim());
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
    const start = performance.now();
    if (request.path.startsWith("/api/") && request.method !== "OPTIONS") {
      response.once("finish", () => {
        if (!String(response.getHeader("content-type")).includes("text/event-stream")) {
          requestHealth.record(response.statusCode, performance.now() - start);
        }
      });
    }
    request.id = randomUUID();
    response.setHeader("X-Request-Id", request.id);
    next();
  });
  app.use(["/api", "/ready", "/health"], (_request, response, next) => {
    response.setHeader("Cache-Control", "private, no-store");
    response.setHeader("X-Robots-Tag", "noindex, nofollow");
    next();
  });
  app.use(morgan((tokens, request, response) => {
    const expressRequest = request as express.Request;
    const route = expressRequest.route?.path;
    return JSON.stringify({
      event: "api_request", requestId: expressRequest.id, method: tokens.method?.(request, response),
      route: typeof route === "string" ? route : undefined, status: Number(tokens.status?.(request, response)) || undefined,
      durationMs: Number(tokens["response-time"]?.(request, response)) || 0,
    });
  }));
}
