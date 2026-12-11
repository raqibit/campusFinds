import { AppError } from "../lib/errors.js";

export const studentIdentityConfig = {
  regularDomain: "ui.edu.ng",
  dlcDomain: "dlc.ui.edu.ng",
  regularMatricPattern: /^[A-Z0-9/-]{4,30}$/,
  dlcEmailPrefixPattern: /^([A-Z]\d{6})\./i,
} as const;

export type StudentType = "regular" | "dlc";

export function classifyStudentEmail(value: string): { email: string; studentType: StudentType; matricNumber?: string } {
  const email = value.trim().toLowerCase();
  const separator = email.lastIndexOf("@");
  const localPart = separator > 0 ? email.slice(0, separator) : "";
  const domain = separator > 0 ? email.slice(separator + 1) : "";
  if (domain === studentIdentityConfig.regularDomain) return { email, studentType: "regular" };
  if (domain === studentIdentityConfig.dlcDomain) {
    const match = localPart.match(studentIdentityConfig.dlcEmailPrefixPattern);
    if (!match?.[1]) throw new AppError(422, "Your DLC school email must begin with your matric number, for example E000000.surname@dlc.ui.edu.ng.", "DLC_MATRIC_REQUIRED");
    return { email, studentType: "dlc", matricNumber: match[1].toUpperCase() };
  }
  throw new AppError(403, "Use an exact University of Ibadan student email address.", "SCHOOL_EMAIL_REQUIRED");
}

export function validateRegularMatricNumber(value: string) {
  const matricNumber = value.trim().toUpperCase();
  if (!studentIdentityConfig.regularMatricPattern.test(matricNumber)) {
    throw new AppError(422, "Enter a valid student or staff number.", "MATRIC_NUMBER_INVALID");
  }
  return matricNumber;
}
