import { Schema, model } from "mongoose";

// One counter per UTC day, shared by concurrent instances. No request content.
const schema = new Schema({
  _id: { type: String, required: true },
  requests: { type: Number, required: true },
}, { versionKey: false });
export const AiUsage = model("AiUsage", schema);
