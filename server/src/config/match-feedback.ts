export const matchFeedbackReasons = ["different_item", "category", "details", "location_or_time", "unclear_photo", "other"] as const;
export type MatchFeedbackReason = typeof matchFeedbackReasons[number];

export const matchFeedbackLabels: Record<MatchFeedbackReason, string> = {
  different_item: "Different item",
  category: "Wrong category",
  details: "Colour, brand or model differs",
  location_or_time: "Location or timing differs",
  unclear_photo: "Photo is unclear",
  other: "Another reason",
};
