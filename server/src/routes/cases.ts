import { Router } from "express";
import { chooseWording, shape } from "../services/public-wording.js";
import { requireAuth } from "../middleware/auth.js";
import * as actions from "../controllers/cases.js";

import { rateLimit } from "express-rate-limit";
import { env } from "../config/env.js";
import * as direct from "../controllers/enquiries.js";
import * as chat from "../controllers/enquiry-chat.js";
import { addChatControls } from "./chat-controls.js";

const router = Router();

router.get("/attention", requireAuth, actions.getAttention);
router.get("/mine", requireAuth, actions.listCases);

if (env.FEATURE_DIRECT_RECOVERY || env.NODE_ENV !== "production") {
  const writes = rateLimit({
    windowMs: 60000,
    limit: 24,
    keyGenerator: (req) => req.auth!.userId,
    standardHeaders: "draft-8",
    legacyHeaders: false,
  });
  router.use("/direct", requireAuth);
  router.post("/direct/wording", writes, async (req, res) => {
    const style = await chooseWording(shape.parse(req.body), env.PUBLIC_WORDING_MODE);
    res.json({ data: style });
  });
  router.get("/direct", direct.list);
  router.post("/direct/report/:report", writes, direct.mutate);
  router.get("/direct/settings", direct.preferences);
  router.patch("/direct/settings", writes, direct.preferences);
  router.get("/direct/:id", direct.get);
  router.post("/direct/:id", writes, direct.mutate);
  router.get("/direct/:id/evidence/:ref", direct.download);
  addChatControls(router, "/direct/:id", chat.controls);
  router.get("/direct/:id/messages", chat.history);
  router.post("/direct/:id/messages", writes, chat.send);
}
export default router;
