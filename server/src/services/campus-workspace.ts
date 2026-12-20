import type { mongo } from "mongoose";
import { env } from "../config/env.js";
import { AppError } from "../lib/errors.js";
import { CampusBinding } from "../models/campus-binding.js";
import { University } from "../models/university.js";

export async function bindCampusDatabase() {
  if (await University.exists({ shortName: { $ne: env.CAMPUS_SHORT_NAME } })) {
    throw new Error("This database contains another institution. Configure a separate MongoDB database for this deployment.");
  }
  const binding = await CampusBinding.findOneAndUpdate(
    { _id: "workspace" },
    { $setOnInsert: { campus: env.CAMPUS_SHORT_NAME } },
    { upsert: true, returnDocument: "after" },
  ).lean();
  if (binding?.campus !== env.CAMPUS_SHORT_NAME) throw new Error("This database is assigned to another institution.");
}

// Checks and maintenance commands must never create a binding in an empty database.
export async function hasActiveWorkspace(db: mongo.Db, campus: string) {
  const options = { projection: { _id: 1 }, maxTimeMS: 2000 };
  const [binding, university] = await Promise.all([
    db.collection<{ _id: string; campus: string }>(CampusBinding.collection.name)
      .findOne({ _id: "workspace", campus }, options),
    db.collection(University.collection.name).findOne({ shortName: campus, active: true }, options),
  ]);
  return Boolean(binding && university);
}

export function findActiveCampus() {
  return University.findOne({ shortName: env.CAMPUS_SHORT_NAME, active: true });
}

export async function activeCampusUniversity() {
  const university = await findActiveCampus();
  if (!university) throw new AppError(503, "This campus workspace is unavailable.", "CAMPUS_UNAVAILABLE");
  return university;
}

export async function activeCampusId() {
  const university = await findActiveCampus().select("_id").lean();
  if (!university) throw new AppError(503, "This campus workspace is unavailable.", "CAMPUS_UNAVAILABLE");
  return university._id;
}
