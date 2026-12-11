import { Schema, model, type InferSchemaType, Types } from "mongoose";

const notificationSchema = new Schema(
  {
    user: { type: Types.ObjectId, ref: "User", required: true, index: true },
    kind: { type: String, enum: ["lost", "found", "match", "claim", "handover", "chat", "forum", "system"], required: true },
    title: { type: String, required: true, trim: true },
    message: { type: String, required: true, trim: true },
    actionPath: { type: String, trim: true },
    watched: Boolean,
    watchPriority: { type: Boolean, select: false },
    dedupeKey: { type: String, trim: true, select: false },
    readAt: { type: Date, default: null },
    pushAvailableAt: { type: Date, default: Date.now, select: false },
    pushFailedAt: { type: Date, select: false },
    pushAttempts: { type: Number, default: 0, select: false },
    pushDeliveredTo: { type: [Types.ObjectId], default: undefined, select: false },
  },
  { timestamps: true },
);

notificationSchema.index({ user: 1, createdAt: -1 });
notificationSchema.index({ user: 1, readAt: 1, createdAt: -1 });
notificationSchema.index({ user: 1, watchPriority: -1, createdAt: -1, _id: -1 });
notificationSchema.index({ pushAvailableAt: 1 }, { sparse: true });
notificationSchema.index(
  { user: 1, dedupeKey: 1 },
  { unique: true, partialFilterExpression: { dedupeKey: { $type: "string" } } },
);

export type NotificationDocument = InferSchemaType<typeof notificationSchema>;
export const Notification = model("Notification", notificationSchema);
