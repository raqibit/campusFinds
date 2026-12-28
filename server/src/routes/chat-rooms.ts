import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { requireAuth } from "../middleware/auth.js";
import { addChatControls } from "./chat-controls.js";
import * as actions from "../controllers/chat-rooms.js";

const router = Router();

router.use(requireAuth);

const roomWrites = rateLimit({
  windowMs: 60_000, limit: 20, keyGenerator: request => request.auth!.userId,
  standardHeaders: "draft-8", legacyHeaders: false,
  message: { error: { code: "CHAT_RATE_LIMITED", message: "Wait a moment before posting again." } },
});

addChatControls(router, "/:roomId", actions.controls);

router.get("/", actions.listRooms);
router.get("/:roomId/messages", actions.listMessages);
router.post("/:roomId/messages", roomWrites, actions.postMessage);
router.patch("/:roomId/messages/:messageId", roomWrites, actions.manageMessage);
router.post("/:roomId/messages/:messageId/report", roomWrites, actions.reportMessage);

export default router;
