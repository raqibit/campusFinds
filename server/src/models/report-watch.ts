import { Schema, model, Types } from "mongoose";
import { reportCategories } from "../config/report-options.js";

const reportWatchSchema = new Schema({
  university: { type: Types.ObjectId, ref: "University", required: true },
  user: { type: Types.ObjectId, ref: "User", required: true },
  q: { type: String, default: "" },
  landmark: { type: String, default: "" },
  category: { type: String, enum: reportCategories },
  type: { type: String, enum: ["all", "lost", "found"], default: "all" },
}, { timestamps: true });

reportWatchSchema.index({ university: 1, user: 1, createdAt: -1 });
export const ReportWatch = model("ReportWatch", reportWatchSchema);
