import { Schema, model, type InferSchemaType, Types } from "mongoose";
import { appealReasons, restrictionReasons } from "../config/student-review.js";
import { avatarStyles, profileAccents, profileThemes, profileVisibilities } from "../config/profile-options.js";

const userSchema = new Schema(
  {
    fullName: { type: String, required: true, trim: true },
    email: { type: String, required: true, trim: true, lowercase: true },
    matricNumber: { type: String, required: true, trim: true, uppercase: true },
    membership: { type: String, enum: ["student", "staff"], default: "student" },
    studentType: { type: String, enum: ["regular", "dlc"], default: "regular", required: true },
    matricVerified: { type: Boolean, default: false },
    passwordHash: { type: String, default: null, select: false },
    university: { type: Types.ObjectId, ref: "University", required: true },
    role: {
      type: String,
      enum: ["student", "finder", "security", "admin"],
      default: "student",
    },
    allowRequests: { type: Boolean, default: true },
    verified: { type: Boolean, default: false },
    identities: [{
      // Keep legacy Google identities readable on existing accounts.
      provider: { type: String, enum: ["google", "apple"], required: true },
      subject: { type: String, required: true, trim: true },
      email: { type: String, trim: true, lowercase: true },
    }],
    suspendedAt: { type: Date, default: null },
    // Time-limited decisions are independent of permanent and deletion-related suspensions.
    restriction: {
      type: new Schema({
        reviewId: { type: Types.ObjectId, required: true },
        by: { type: Types.ObjectId, ref: "User", required: true },
        until: { type: Date, required: true },
        reason: { type: String, enum: Object.keys(restrictionReasons), required: true },
        appeal: { type: String, enum: Object.keys(appealReasons) },
        upheldAt: Date,
      }, { _id: false }),
      default: undefined,
      select: false,
    },
    deletionRequest: {
      type: new Schema({
        status: { type: String, enum: ["pending", "declined", "approved"] },
        requestedAt: Date,
        decidedAt: Date,
        decidedBy: { type: Types.ObjectId, ref: "User" },
      }, { _id: false }),
      default: undefined,
      select: false,
    },
    profile: {
      type: new Schema({
        status: String, bio: String, course: String, career: String, photo: String, bannerVersion: String,
        avatar: { type: String, enum: avatarStyles },
        visibility: { type: String, enum: profileVisibilities },
        accent: { type: String, enum: profileAccents },
        theme: { type: String, enum: [...profileThemes, "warm", "bright"] },
      }, { _id: false }),
      default: undefined,
      select: false,
    },
    profileBanner: { type: Buffer, select: false },
    studyGoalMinutes: { type: Number, min: 5, max: 480, select: false },
    pushPreferences: {
      type: new Schema({ lost: Boolean, found: Boolean, match: Boolean, claim: Boolean, handover: Boolean, chat: Boolean, forum: Boolean, quietHours:Boolean }, { _id: false }),
      default: undefined,
      select: false,
    },
  },
  { timestamps: true },
);

userSchema.index({ email: 1 }, { unique: true });
userSchema.index({ university: 1, matricNumber: 1 }, { unique: true });
userSchema.index({ university: 1, studentType: 1, matricVerified: 1 });
userSchema.index({ university: 1, "deletionRequest.status": 1, "deletionRequest.requestedAt": 1 });
userSchema.index({ university: 1, "restriction.until": 1, _id: 1 }, { partialFilterExpression: { "restriction.until": { $exists: true } } });
userSchema.index({ "identities.provider": 1, "identities.subject": 1 }, { unique: true, sparse: true });
userSchema.index({ university: 1, "profile.visibility": 1, verified: 1, suspendedAt: 1, fullName: 1, _id: 1 }, {
  collation: { locale: "en", strength: 2 },
});

export function sharedCampusProfiles(university: string) {
  return { university, verified: true, suspendedAt: null, "profile.visibility": "campus" as const };
}

export type UserDocument = InferSchemaType<typeof userSchema>;
export const User = model("User", userSchema);
