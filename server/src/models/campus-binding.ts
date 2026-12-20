import { Schema, model } from "mongoose";

// One deployment owns one workspace, even when multiple API instances start.
const campusBindingSchema = new Schema({
  _id: { type: String, required: true },
  campus: { type: String, required: true },
});

export const CampusBinding = model("CampusBinding", campusBindingSchema);
