import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { requireAuth } from "../middleware/auth.js";
import { addChatControls } from "./chat-controls.js";
import * as actions from "../controllers/chats.js";

const router = Router();

router.use(requireAuth);

const messageLimiter = rateLimit({
  windowMs: 60_000,
  limit: 30,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: { code: "CHAT_RATE_LIMITED", message: "Please wait before sending another message." } },
});

addChatControls(router, "/:matchId", actions.controls);

router.get("/:matchId/messages", actions.listMessages);
router.post("/:matchId/messages", messageLimiter, actions.postMessage);

export default router;
