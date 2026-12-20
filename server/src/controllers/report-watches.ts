import { createHash } from "node:crypto";
import { Types } from "mongoose";
import { z } from "zod";
import { reportCategories } from "../config/report-options.js";
import { findCampusLandmark } from "../config/campus-landmarks.js";
import { env } from "../config/env.js";
import { asyncRoute, AppError } from "../lib/errors.js";
import { ReportWatch } from "../models/report-watch.js";
import { canonicalWatchPlace, watchWords } from "../services/report-watch.js";

export const listWatches = asyncRoute(async (request, response) => {
  const { userId: user, universityId: university } = request.auth!;
  const rows = await ReportWatch.find({ user, university }).select("q landmark category type").sort({ createdAt: -1, _id: -1 }).lean();
  response.json({ data: rows.map(({ _id, q, landmark, category, type }) => ({ id: _id, q, landmark, category, type })) });
});

export const createWatch = asyncRoute(async (request, response) => {
  const input = z.object({ q: z.string().trim().max(100).default(""), landmark: z.string().trim().max(150).default(""),
    category: z.enum(reportCategories).optional(), type: z.enum(["all", "lost", "found"]).default("all"),
  }).parse(request.body);
  const { userId: user, universityId: university } = request.auth!;
  const keywordPlace = !input.landmark && env.CAMPUS_SHORT_NAME === "UI" && findCampusLandmark(input.q);
  const q = keywordPlace ? "" : input.q;
  const landmark = keywordPlace ? keywordPlace.name : canonicalWatchPlace(input.landmark);
  const words = [...new Set(watchWords(q))].sort();
  if (!words.length && !watchWords(landmark).length && !input.category) throw new AppError(422, "Choose a category, keyword, or landmark to watch.", "WATCH_EMPTY");
  const signature = JSON.stringify([user, university, words, watchWords(landmark), input.category, input.type]);
  const _id = new Types.ObjectId(createHash("sha256").update(signature).digest().subarray(0, 12));
  const now = new Date();
  const row = await ReportWatch.findOneAndUpdate({ _id, user, university },
    { $setOnInsert: { ...input, q, landmark, createdAt: now, updatedAt: now } },
    { upsert: true, returnDocument: "after", timestamps: false }).lean();
  response.json({ data: { id: row._id, q: row.q, landmark: row.landmark, category: row.category, type: row.type } });
});

export const deleteWatch = asyncRoute(async (request, response) => {
  const id = z.string().regex(/^[a-f\d]{24}$/i).parse(request.params.id);
  await ReportWatch.deleteOne({ _id: id, user: request.auth!.userId, university: request.auth!.universityId });
  response.status(204).end();
});
