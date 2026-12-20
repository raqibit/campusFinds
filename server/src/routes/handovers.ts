import { Router } from "express";
import { requireAuth } from "../middleware/auth.js";
import * as actions from "../controllers/handovers.js";

const router = Router();

router.use(requireAuth);
router.get("/my", actions.listMyHandovers);
router.get("/:handoverId", actions.getHandover);
router.patch("/:handoverId/confirm", actions.confirmHandover);

export default router;
