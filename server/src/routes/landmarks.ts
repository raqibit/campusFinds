import { Router } from "express";
import * as actions from "../controllers/landmarks.js";

const router = Router();

router.get("/stations/:id", actions.getStation);
router.get("/", actions.listLandmarks);

export default router;
