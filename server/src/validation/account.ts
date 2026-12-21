import { z } from "zod";

const email = z.string().trim().max(254).email().transform(value => value.toLowerCase());
const code = z.string().regex(/^\d{6}$/);

// bcrypt uses at most 72 bytes, which is distinct from the character count for Unicode.
function password(min: number) {
  return z.string().min(min).max(128).refine(value =>
    Buffer.byteLength(value, "utf8") <= 72, "Password must be 72 bytes or fewer.");
}

export const emailSchema = z.object({ email });
export const loginSchema = emailSchema.extend({ password: password(1) });
export const registerSchema = emailSchema.extend({
  fullName: z.string().trim().min(3).max(80),
  matricNumber: z.string().trim().min(4).max(30).transform(value => value.toUpperCase()).optional(),
  password: password(8),
});
export const verifySchema = emailSchema.extend({
  code, registration: registerSchema.omit({ email: true }).optional(),
});
export const resetPasswordSchema = emailSchema.extend({ code, password: registerSchema.shape.password });
