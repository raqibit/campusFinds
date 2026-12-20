import { env } from "../config/env.js";
import { z } from "zod";
import { searchCampusLandmarks } from "../config/campus-landmarks.js";
import { AppError } from "../lib/errors.js";
import { reportingStations } from "../services/reporting-stations.js";
import type { RequestHandler } from "express";

export const getStation: RequestHandler = (request, response) => {
  const station = reportingStations().find(place => place.id === request.params.id);
  if (!station) throw new AppError(404, "This reporting station is unavailable.", "REPORTING_STATION_UNAVAILABLE");
  response.json({ data: station });
};

export const listLandmarks: RequestHandler = (request, response) => {
  const { q, handover } = z.object({
    q: z.string().trim().max(100).default(""),
    handover: z.enum(["true", "false"]).optional(),
  }).parse(request.query);
  const places = env.CAMPUS_SHORT_NAME === "UI" ? searchCampusLandmarks(q) : [];
  response.set("Cache-Control", "public, max-age=300");
  response.json({ data: handover === "true" ? places.filter((place) => place.handover) : places });
};
