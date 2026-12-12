import { Schema, model, Types } from "mongoose";
import { reportCategories } from "../config/report-options.js";

const schema = new Schema({
  owner: { type: Types.ObjectId, required: true, ref: "User" },
  university: { type: Types.ObjectId, required: true, ref: "University" },
  title: { type: String, required: true },
  category: { type: String, enum: reportCategories, required: true },
  brand: String,
  model: String,
  colour: String,
  distinguishingFeatures: String,
  serialNumber: String,
  photoKey: String,
  proofKey: String,
  recoveredAt: Date,
  tag: { type: String, select: false },
}, { timestamps: true });

schema.index({ university: 1, owner: 1, createdAt: -1 });
schema.index({ tag: 1 }, { unique: true, sparse: true });
schema.index({ photoKey: 1 }, { sparse: true });
schema.index({ proofKey: 1 }, { sparse: true });

export const Belonging = model("Belonging", schema);
