import { Router } from "express";
import { requireAuth } from "../middleware/auth.js";
import * as actions from "../controllers/report-watches.js";

const router = Router();

router.use(requireAuth, (_request, response, next) => { response.set("Cache-Control", "private, no-store"); next(); });
router.get("/", actions.listWatches);
router.post("/", actions.createWatch);
router.delete("/:id", actions.deleteWatch);

export default router;
