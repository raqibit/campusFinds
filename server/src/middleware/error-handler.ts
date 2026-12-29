import type { ErrorRequestHandler, RequestHandler } from "express";
import { isTransientDatabaseError } from "../config/database-policy.js";
import { ZodError } from "zod";
import { AppError } from "../lib/errors.js";

function isErrorRecord(error: unknown): error is Record<string, unknown> {
  return typeof error === "object" && error !== null;
}

export const notFound: RequestHandler = (_request, _response, next) => {
  next(new AppError(404, "This CampusFind endpoint was not found.", "NOT_FOUND"));
};

export const errorHandler: ErrorRequestHandler = (error: unknown, request, response, next) => {
  if (response.headersSent) {
    next(error);
    return;
  }
  if (error instanceof ZodError) {
    response.status(422).json({
      error: {
        code: "VALIDATION_ERROR",
        message: "Please check the submitted information.",
        fields: error.flatten().fieldErrors,
      },
    });
    return;
  }

  // Only inspect known metadata. Parser errors may include the full request body.
  const info: Record<string, unknown> = isErrorRecord(error) ? error : {};
  if (info.code === 11000) {
    response.status(409).json({
      error: { code: "DUPLICATE_RECORD", message: "This record already exists." },
    });
    return;
  }

  if (info.type === "entity.too.large" || info.status === 413 || info.code === "LIMIT_FILE_SIZE") {
    response.status(413).json({ error: { code: "REQUEST_TOO_LARGE", message: "The uploaded information exceeds the allowed size." } });
    return;
  }

  if (info.type === "charset.unsupported" || info.type === "encoding.unsupported") {
    response.status(415).json({ error: { code: "UNSUPPORTED_ENCODING", message: "Use a supported request encoding." } });
    return;
  }

  if (info.type === "entity.parse.failed" || info.type === "request.size.invalid" ||
    info.type === "request.aborted" || info.name === "MulterError") {
    response.status(400).json({ error: { code: "INVALID_REQUEST_BODY", message: "The submitted request could not be read." } });
    return;
  }

  if (info.name === "CastError") {
    response.status(400).json({
      error: { code: "INVALID_IDENTIFIER", message: "The supplied record identifier is invalid." },
    });
    return;
  }

  const transient = isTransientDatabaseError(error);
  const statusCode = transient ? 503 : error instanceof AppError ? error.statusCode : 500;
  if (transient) response.set("Retry-After", "2");
  if (statusCode >= 500) {
    console.error("CampusFind API request failed", {
      requestId: request.id,
      errorName: error instanceof Error && /^[A-Za-z]{1,45}Error$/.test(error.name) ? error.name : "UnknownError",
      errorCode: typeof info.code === "number" ? info.code : undefined,
      method: request.method,
      route: typeof request.route?.path === "string" ? request.route.path : undefined,
    });
  }
  response.status(statusCode).json({
    error: {
      code: transient ? "DATABASE_UNAVAILABLE" : error instanceof AppError ? error.code : "INTERNAL_ERROR",
      message: transient ? "The database is reconnecting. Check your last action before retrying." : error instanceof AppError ? error.message : "An unexpected error occurred.",
      ...(statusCode >= 500 && request.id ? { requestId: request.id } : {}),
    },
  });
};
