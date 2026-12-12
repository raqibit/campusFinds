import { memberIdentity } from "../config/campus.js";
import { env } from "../config/env.js";

export function canManageBelongings(membership?: string) {
  return env.FEATURE_BELONGINGS && membership === "student";
}

export function hasBelongingsAccess(email: string, role: string) {
  if (!env.FEATURE_BELONGINGS || !["finder", "student"].includes(role)) return false;
  try { return canManageBelongings(memberIdentity(email).membership); }
  catch { return false; }
}
