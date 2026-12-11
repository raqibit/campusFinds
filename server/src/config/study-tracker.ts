export const studyActivities = ["reading", "revision", "assignment"] as const;
export type StudyActivity = (typeof studyActivities)[number];
