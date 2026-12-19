import { Router } from "express";
import { requireAdmin, requireAuth } from "../middleware/auth.js";
import * as actions from "../controllers/account-deletions.js";

const router = Router();

router.use(requireAuth);
router.get("/me", actions.getMyRequest);
router.post("/me", actions.requestDeletion);
router.delete("/me", actions.cancelRequest);
router.get("/", requireAdmin, actions.listRequests);
router.patch("/:id", requireAdmin, actions.reviewRequest);

export default router;
