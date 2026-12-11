import { model, Schema, Types, type InferSchemaType } from "mongoose";

const studyGroupSchema = new Schema({
  university: { type: Types.ObjectId, ref: "University", required: true },
  organizer: { type: Types.ObjectId, ref: "User", required: true },
  participants: { type: [Types.ObjectId], ref: "User", default: [], select: false },
  title: { type: String, required: true },
  course: { type: String, required: true },
  location: { type: String, required: true },
  scheduledFor: { type: Date, required: true },
  capacity: { type: Number, default: null },
  cancelledAt: { type: Date, default: null },
  revision: { type: Number, required: true, default: 0 },
}, { timestamps: true });

studyGroupSchema.index({ university: 1, cancelledAt: 1, scheduledFor: 1, _id: 1 });
studyGroupSchema.index({ university: 1, participants: 1, scheduledFor: 1 });

export type StudyGroupRecord = InferSchemaType<typeof studyGroupSchema> & { _id: Types.ObjectId };
export const StudyGroup = model("StudyGroup", studyGroupSchema);
