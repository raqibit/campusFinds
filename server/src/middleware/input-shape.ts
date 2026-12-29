import type { RequestHandler } from "express";
import { AppError } from "../lib/errors.js";

// API clients submit field values. Only the server constructs database paths and operators.
// Iterate instead of recursing so even deeply nested JSON has a bounded call stack.
const reserved = new Set(["__proto__", "constructor", "prototype"]);
export function validFieldShape(input: unknown): boolean {
  const queue = [{ value: input, depth: 0 }];
  let fields = 0;
  while (queue.length) {
    const current = queue.pop();
    if (!current || !current.value || typeof current.value !== "object") continue;
    if (current.depth > 16) return false;
    for (const [key, value] of Object.entries(current.value)) {
      if (++fields > 4096 || reserved.has(key) || key.startsWith("$") || key.includes(".") || key.includes("\0")) return false;
      if (value && typeof value === "object") queue.push({ value, depth: current.depth + 1 });
    }
  }
  return true;
}

export const validateInputShape: RequestHandler = (request, _response, next) => {
  if (!validFieldShape(request.body) || !validFieldShape(request.query)) {
    next(new AppError(400, "Please check the submitted fields.", "INVALID_FIELDS"));
    return;
  }
  next();
};
