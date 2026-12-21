import { AppError } from "../lib/errors.js";
import { dlcStudentDomain, regularStudentDomains, studentEmailGuidance } from "./student-domains.js";

export const studentIdentityConfig = {
  regularMatricPattern: /^[A-Z0-9/-]{4,30}$/,
  dlcEmailPrefixPattern: /^([A-Z]\d{6})\./i,
} as const;

export type StudentType = "regular" | "dlc";

export function classifyStudentEmail(value: string): { email: string; studentType: StudentType; matricNumber?: string } {
  const email = value.trim().toLowerCase();
  const separator = email.indexOf("@");
  const localPart = separator > 0 ? email.slice(0, separator) : "";
  const domain = separator > 0 ? email.slice(separator + 1) : "";
  if (regularStudentDomains.some(allowed => domain === allowed)) return { email, studentType: "regular" };
  if (domain === dlcStudentDomain) {
    const match = localPart.match(studentIdentityConfig.dlcEmailPrefixPattern);
    if (!match?.[1]) throw new AppError(422, `Your DLC school email must begin with your matric number, for example E000000.surname@${dlcStudentDomain}.`, "DLC_MATRIC_REQUIRED");
    return { email, studentType: "dlc", matricNumber: match[1].toUpperCase() };
  }
  throw new AppError(403, studentEmailGuidance, "SCHOOL_EMAIL_REQUIRED");
}

export function validateRegularMatricNumber(value: string) {
  const matricNumber = value.trim().toUpperCase();
  if (!studentIdentityConfig.regularMatricPattern.test(matricNumber)) {
    throw new AppError(422, "Enter a valid student or staff number.", "MATRIC_NUMBER_INVALID");
  }
  return matricNumber;
}
