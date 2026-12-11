import { Schema, model, type InferSchemaType } from "mongoose";

const forumTopicSchema = new Schema(
  {
    slug: { type: String, required: true, trim: true, lowercase: true, unique: true },
    title: { type: String, required: true, trim: true, maxlength: 80 },
    description: { type: String, required: true, trim: true, maxlength: 240 },
    kind: { type: String, enum: ["fun", "studies"], required: true },
    position: { type: Number, required: true, default: 0 },
    active: { type: Boolean, default: true, index: true },
  },
  { timestamps: true },
);

export type ForumTopicDocument = InferSchemaType<typeof forumTopicSchema>;
export const ForumTopic = model("ForumTopic", forumTopicSchema);
