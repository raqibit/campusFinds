export const statusTextLimit = 320;
export const statusLifetimeMs = 24 * 60 * 60 * 1000;
export const statusTones = ["sage", "sky", "sand"] as const;
export const statusReactions = ["wave", "heart", "clap"] as const;

export type StatusTone = (typeof statusTones)[number];
export type StatusReaction = (typeof statusReactions)[number];
