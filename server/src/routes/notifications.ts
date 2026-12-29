import { Router } from "express";
import { requireAuth } from "../middleware/auth.js";
import * as actions from "../controllers/notifications.js";

const router = Router();

router.use(requireAuth);
router.get("/summary", actions.getNotificationSummary);
router.get("/preferences", actions.getPreferences);
router.patch("/preferences", actions.updatePreferences);
router.post("/push-subscriptions", actions.subscribe);
router.delete("/push-subscriptions", actions.unsubscribe);
router.get("/", actions.listNotifications);
router.patch("/read-all", actions.markAllRead);
router.patch("/:notificationId/read", actions.markRead);

export default router;
