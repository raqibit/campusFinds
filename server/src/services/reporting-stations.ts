import { campusLandmarks } from "../config/campus-landmarks.js";
import { env } from "../config/env.js";

export function reportingStations() {
  if (env.CAMPUS_SHORT_NAME !== "UI") return [];
  const approved = new Set(env.CAMPUS_REPORTING_STATIONS.split(",").map(value => value.trim()));
  return campusLandmarks.filter(place => approved.has(place.id)).map(place => ({ id: place.id, name: place.name }));
}
