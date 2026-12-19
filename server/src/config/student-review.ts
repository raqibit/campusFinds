export const restrictionReasons = {
  privacy: "Sharing private information",
  safety: "Unsafe conduct during recovery",
  harassment: "Harassment or abusive content",
  misuse: "Misuse of campus reporting tools",
} as const;

export const appealReasons = {
  mistake: "The decision was made in error",
  compromised: "Someone else used my account",
  resolved: "I have corrected the issue",
  clarification: "I need the case reviewed",
} as const;

export type RestrictionReason = keyof typeof restrictionReasons;
export type AppealReason = keyof typeof appealReasons;
