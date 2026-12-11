import { AppError } from "../lib/errors.js";

const emailPattern = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i;
const phonePattern = /(?:\+?\d[\d\s().-]{7,}\d)/;

export function assertNoContactDetails(
  text: string,
  message = "Keep phone numbers and email addresses out of the public forum.",
  code = "FORUM_CONTACT_DETAILS_BLOCKED",
) {
  if (emailPattern.test(text) || phonePattern.test(text)) throw new AppError(422, message, code);
}
