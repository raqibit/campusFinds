import { model, Schema, Types } from "mongoose";

const campusFollowSchema = new Schema({
  university: { type: Types.ObjectId, ref: "University", required: true },
  follower: { type: Types.ObjectId, ref: "User", required: true },
  member: { type: Types.ObjectId, ref: "User", required: true },
}, { timestamps: true });

campusFollowSchema.index({ university: 1, follower: 1, member: 1 }, { unique: true });
campusFollowSchema.index({ university: 1, member: 1 });

export const CampusFollow = model("CampusFollow", campusFollowSchema);
