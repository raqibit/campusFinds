import { env } from "../config/env.js";
import { Router } from "express";
import { z } from "zod";
import { searchCampusLandmarks } from "../config/campus-landmarks.js";

const router = Router();

router.get("/", (request, response) => {
  const { q, handover } = z.object({
    q: z.string().trim().max(100).default(""),
    handover: z.enum(["true", "false"]).optional(),
  }).parse(request.query);
  const places = env.CAMPUS_SHORT_NAME === "UI" ? searchCampusLandmarks(q) : [];
  response.set("Cache-Control", "public, max-age=300");
  response.json({ data: handover === "true" ? places.filter((place) => place.handover) : places });
});

export default router;
