import { env } from "./env.js";
import { classifyStudentEmail } from "./identity.js";
import { AppError } from "../lib/errors.js";

export function memberIdentity(email: string) {
  email = email.trim().toLowerCase();
  if (email.endsWith("@" + env.CAMPUS_EMAIL_DOMAIN) && env.CAMPUS_STAFF_EMAILS.toLowerCase().split(",").some(value => value.trim() === email)) {
    return { email, studentType: "regular" as const, membership: "staff" as const, matricNumber: undefined };
  }
  if (env.CAMPUS_SHORT_NAME === "UI") return { ...classifyStudentEmail(email), membership: "student" as const };
  if (email.split("@")[1] !== env.CAMPUS_EMAIL_DOMAIN) throw new AppError(403, "Use your institution email address.", "SCHOOL_EMAIL_REQUIRED");
  return { email, studentType: "regular" as const, membership: "student" as const, matricNumber: undefined };
}
