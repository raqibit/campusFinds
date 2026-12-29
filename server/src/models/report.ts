import { Schema, model, type InferSchemaType, Types } from "mongoose";
import { reportCategories } from "../config/report-options.js";

const reportSchema = new Schema(
  {
    university: { type: Types.ObjectId, ref: "University", required: true, index: true },
    reporter: { type: Types.ObjectId, ref: "User", required: true, index: true },
    type: { type: String, enum: ["lost", "found"], required: true, index: true },
    title: { type: String, required: true, trim: true },
    privateClaimFor: { type: Types.ObjectId, ref: "Report", immutable: true },
    belonging: { type: Types.ObjectId, ref: "Belonging", select: false },
    campusNoticePending: { type: Boolean, select: false },
    campusNoticeCursor: { type: Types.ObjectId, select: false },
    isSample: { type: Boolean, immutable: true },
    category: {
      type: String,
      enum: reportCategories,
      required: true,
      index: true,
    },
    publicDescription: { type: String, required: true, trim: true },
    privateDetails: { type: String, trim: true, select: false },
    attributes: {
      colour: { type: String, trim: true, lowercase: true },
      brand: { type: String, trim: true, lowercase: true },
      model: { type: String, trim: true, lowercase: true },
    },
    location: {
      label: { type: String, required: true, trim: true },
      latitude: { type: Number, min: -90, max: 90 },
      longitude: { type: Number, min: -180, max: 180 },
      unknown: Boolean,
      noticedAt: { type: String, trim: true },
    },
    happenedAt: { type: Date, default: null, index: true },
    timeWindow: { type: String, enum: ["morning", "afternoon", "evening", "night"] },
    imageUrls: [{ type: String, trim: true }],
    photoKinds: { type: [{ type: String, enum: ["actual", "reference"] }], default: undefined },
    trashedAt: { type: Date, select: false },
    restoreStatus: { type: String, enum: ["open", "archived"], select: false },
    resolution: { type: String, enum: ["self_recovered"] },
    handoverClaim: { type: Types.ObjectId, ref: "Claim", select: false },
    pickupDesk: { type: new Schema({
      location: { type: String, required: true },
      hours: { type: String, required: true },
      receivedAt: { type: Date, required: true },
    }, { _id: false }), select: false },
    pickupReceivedBy: { type: Types.ObjectId, ref: "User", select: false },
    moderationState: { type: String, enum: ["flagged", "appealed", "reviewed"], select: false },
    moderationHistory: { type: [new Schema({
      action: { type: String, required: true }, reason: { type: String, required: true },
      actor: { type: Types.ObjectId, ref: "User", required: true }, at: { type: Date, required: true },
      previous: String, next: String,
    }, { _id: false })], default: undefined, select: false },
    editRevision: { type: Number, default: 0, select: false },
    imageKeys: { type: [String], select: false, default: undefined },
    localFeatures: { type: new Schema<{ version: string; text: number[]; photos: number[][] }>({
      version: String, text: [Number], photos: [[Number]],
    }, { _id: false }), select: false },
    imageEmbedding: { type: [Number], select: false, default: undefined },
    photoFingerprints: { type: [new Schema({ hash: String, colour: [Number] }, { _id: false })], select: false, default: undefined },
    imageEmbeddingModel: { type: String, trim: true, default: null, select: false },
    imageDescriptorEmbedding: { type: [Number], select: false, default: undefined },
    imageDescriptorEmbeddingModel: { type: String, trim: true, default: null, select: false },
    imageAnalysisModel: { type: String, trim: true, default: null, select: false },
    imageAnalysis: {
      type: {
        itemType: { type: String, trim: true },
        dominantColours: [{ type: String, trim: true }],
        visibleMaterials: [{ type: String, trim: true }],
        distinctiveFeatures: [{ type: String, trim: true }],
        brand: { type: String, trim: true, default: null },
        personalTextVisible: { type: Boolean, default: false },
      },
      select: false,
      default: undefined,
    },
    matchingConsentAt: { type: Date, default: null, select: false },
    textEmbedding: { type: [Number], select: false, default: undefined },
    textEmbeddingModel: { type: String, trim: true, default: null },
    textEmbeddingSourceHash: { type: String, trim: true, default: null, select: false },
    status: {
      type: String,
      enum: ["open", "matched", "claimed", "returned", "archived", "rejected"],
      default: "open",
      index: true,
    },
  },
  { timestamps: true },
);

reportSchema.index({ campusNoticePending: 1, _id: 1 }, { partialFilterExpression: { campusNoticePending: true } });
reportSchema.index({ university: 1, type: 1, category: 1, status: 1, happenedAt: -1 });
// Owner activity, trash and duplicate checks all use this stable order.
reportSchema.index({ university: 1, reporter: 1, createdAt: -1, _id: -1 });
reportSchema.index({ university: 1, createdAt: -1, _id: -1 });
reportSchema.index({ imageKeys: 1 }, { sparse: true });
reportSchema.index({ belonging: 1, createdAt: -1 }, { partialFilterExpression: { belonging: { $exists: true } } });
reportSchema.index({ university: 1, type: 1, category: 1, createdAt: -1, _id: -1 });
reportSchema.index({ university: 1, category: 1, createdAt: -1, _id: -1 });
reportSchema.index({ title: "text", publicDescription: "text", "location.label": "text" });

export type ReportDocument = InferSchemaType<typeof reportSchema>;
export const Report = model("Report", reportSchema);
