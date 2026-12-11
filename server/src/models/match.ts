import { Schema, model, type InferSchemaType, Types } from "mongoose";
import { matchFeedbackReasons } from "../config/match-feedback.js";

const matchSchema = new Schema(
  {
    university: { type: Types.ObjectId, ref: "University", required: true, index: true },
    lostReport: { type: Types.ObjectId, ref: "Report", required: true },
    foundReport: { type: Types.ObjectId, ref: "Report", required: true },
    scoringVersion: { type: String, default: "baseline-v1" },
    reasons: { type: [String], default: undefined },
    imageCompared: Boolean,
    candidateThreshold: Number,
    alertThreshold: Number,
    score: { type: Number, min: 0, max: 100, required: true },
    factors: {
      image: { type: Number, min: 0, max: 100, required: true },
      text: { type: Number, min: 0, max: 100, required: true },
      attributes: { type: Number, min: 0, max: 100, required: true },
      location: { type: Number, min: 0, max: 100, required: true },
      date: { type: Number, min: 0, max: 100, required: true },
    },
    descriptionAssessment: { type: Schema.Types.Mixed, select: false },
    feedback: { type: new Schema({
      reason: { type: String, enum: matchFeedbackReasons, required: true },
      recordedAt: { type: Date, required: true },
    }, { _id: false }), select: false },
    status: {
      type: String,
      enum: ["suggested", "reviewing", "approved", "rejected"],
      default: "suggested",
    },
    notifiedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

matchSchema.index({ lostReport: 1, foundReport: 1 }, { unique: true });
matchSchema.index({ university: 1, score: -1, status: 1 });
matchSchema.index({ university: 1, lostReport: 1, status: 1, score: -1, createdAt: -1 });
matchSchema.index({ university: 1, foundReport: 1, status: 1, score: -1, createdAt: -1 });

export type MatchDocument = InferSchemaType<typeof matchSchema>;
export const Match = model("Match", matchSchema);
