import jwt from "jsonwebtoken";
import { env } from "../config/env.js";

export interface TokenPayload extends jwt.JwtPayload {
  sub: string;
  universityId: string;
  sid: string;
  iat?: number;
  exp?: number;
}

export type UserRole = "student" | "finder" | "security" | "admin";

export function signAccessToken(payload: TokenPayload) {
  return jwt.sign(payload, env.JWT_SECRET, { expiresIn: "15m", algorithm: "HS256", issuer: "campusfind-api", audience: "campusfind-app" });
}
