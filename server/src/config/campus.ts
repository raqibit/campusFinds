import { Schema, model } from "mongoose";
import { env } from "./env.js";
import { classifyStudentEmail } from "./identity.js";
import { AppError } from "../lib/errors.js";
import { University } from "../models/university.js";

const CampusBinding = model("CampusBinding", new Schema({ _id: String, campus: { type: String, required: true } }));

// Workers use private storage and delivery credentials belonging to this deployment.
export async function bindCampusDatabase() {
  if (await University.exists({ shortName: { $ne: env.CAMPUS_SHORT_NAME } })) {
    throw new Error("This database contains another institution. Configure a separate MongoDB database for this deployment.");
  }
  await CampusBinding.updateOne({ _id: "workspace" }, { $setOnInsert: { campus: env.CAMPUS_SHORT_NAME } }, { upsert: true });
  const binding = await CampusBinding.findById("workspace").lean();
  if (binding?.campus !== env.CAMPUS_SHORT_NAME) throw new Error("This database is assigned to another institution.");
}

export function ensureLocalCampus() {
  return University.updateOne({ shortName: env.CAMPUS_SHORT_NAME }, {
    $setOnInsert: {
      name: env.CAMPUS_NAME,
      shortName: env.CAMPUS_SHORT_NAME,
      emailDomain: env.CAMPUS_EMAIL_DOMAIN,
      campuses: ["Main Campus"],
      active: true,
    },
  }, { upsert: true });
}

export function memberIdentity(email: string) {
  email = email.trim().toLowerCase();
  if (email.endsWith("@" + env.CAMPUS_EMAIL_DOMAIN) && env.CAMPUS_STAFF_EMAILS.toLowerCase().split(",").some(value => value.trim() === email)) {
    return { email, studentType: "regular" as const, membership: "staff" as const, matricNumber: undefined };
  }
  if (env.CAMPUS_SHORT_NAME === "UI") return { ...classifyStudentEmail(email), membership: "student" as const };
  if (email.split("@")[1] !== env.CAMPUS_EMAIL_DOMAIN) throw new AppError(403, "Use your institution email address.", "SCHOOL_EMAIL_REQUIRED");
  return { email, studentType: "regular" as const, membership: "student" as const, matricNumber: undefined };
}
