import { Router } from "express";
import { requireAdmin, requireAuth } from "../middleware/auth.js";
import * as actions from "../controllers/report-moderation.js";

const router = Router();

router.use(requireAuth);
router.get("/", requireAdmin, actions.listReports);
router.post("/:id", actions.moderateReport);

export default router;
