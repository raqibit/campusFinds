import { Router } from "express";
import { requireAuth } from "../middleware/auth.js";
import * as actions from "../controllers/cases.js";

const router = Router();

router.get("/attention", requireAuth, actions.getAttention);
router.get("/mine", requireAuth, actions.listCases);

export default router;
