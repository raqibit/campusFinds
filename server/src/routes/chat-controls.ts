import type { Router } from "express";
import { rateLimit } from "express-rate-limit";
import type { makeChatControls } from "../controllers/chat-controls.js";

const controlsLimiter = rateLimit({
  windowMs: 60_000, limit: 120, keyGenerator: request => request.auth!.userId,
  standardHeaders: "draft-8", legacyHeaders: false,
  message: { error: { code: "CHAT_RATE_LIMITED", message: "Wait a moment before updating chat again." } },
});

export function addChatControls(router: Router, path: string, controls: ReturnType<typeof makeChatControls>) {
  router.get(path + "/events", controls.events);
  router.patch(path + "/preferences", controlsLimiter, controls.preferences);
  router.put(path + "/typing", controlsLimiter, controls.typing);
  router.put(path + "/read", controlsLimiter, controls.read);
}
