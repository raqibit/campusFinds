import { model, Schema, Types } from "mongoose";
import { studyActivities } from "../config/study-tracker.js";

const studySessionSchema = new Schema({
  user: { type: Types.ObjectId, ref: "User", required: true },
  university: { type: Types.ObjectId, ref: "University", required: true },
  activity: { type: String, enum: studyActivities, required: true },
  minutes: { type: Number, min: 1, max: 720, required: true },
  day: { type: String, required: true },
  note: { type: String, default: "" },
}, { timestamps: true });

studySessionSchema.index({ university: 1, user: 1, day: -1, createdAt: -1, _id: -1 });
export const StudySession = model("StudySession", studySessionSchema);
