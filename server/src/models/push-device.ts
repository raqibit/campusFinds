import { Schema, model, Types } from "mongoose";

const pushDeviceSchema = new Schema({
  user: { type: Types.ObjectId, ref: "User", required: true },
  session: { type: Types.ObjectId, ref: "UserSession", required: true },
  endpoint: { type: String, required: true, unique: true },
  authHash: { type: String, required: true, select: false },
  enabledAt: { type: Date, required: true },
}, { timestamps: true });

pushDeviceSchema.index({ user: 1, session: 1 });

export const PushDevice = model("PushDevice", pushDeviceSchema);
