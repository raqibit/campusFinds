import { Schema, model, Types } from "mongoose";
import { campusRoomIds } from "../config/chat.js";

const roomMessageSchema = new Schema({
  university: { type: Types.ObjectId, ref: "University", required: true },
  room: { type: String, enum: campusRoomIds, required: true },
  sender: { type: Types.ObjectId, ref: "User", required: true },
  clientMessageId: { type: String, required: true, maxlength: 64 },
  body: { type: String, required: true, maxlength: 2000 },
  hiddenAt: Date, editedAt: Date, replyTo: Types.ObjectId,
  pinned: Boolean, reactions: [Schema.Types.ObjectId],
}, { timestamps: true });
roomMessageSchema.index({ university: 1, room: 1, createdAt: -1, _id: -1 });
roomMessageSchema.index({ university: 1, room: 1, sender: 1, clientMessageId: 1 }, { unique: true });

export const RoomMessage = model("RoomMessage", roomMessageSchema);
