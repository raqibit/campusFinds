export const avatarStyles = ["initials", "campus-jersey", "gele", "aso-oke", "headphones"] as const;
export const profileVisibilities = ["private", "campus"] as const;
export const profileAccents = ["blue", "green", "plum", "amber"] as const;
export const profileThemes = ["system", "light", "dark", "dim"] as const;
export const profileThemeStoragePrefix = "campusfind-theme:";
export const profileImageTypes = ["image/jpeg", "image/png", "image/webp"] as const;
export const profileImageMaxBytes = 4 * 1024 * 1024;
export const profileBannerSize = { width: 1200, height: 420 } as const;
export const campusMemberScopes = ["campus", "following"] as const;

export type AvatarStyle = (typeof avatarStyles)[number];
export type ProfileVisibility = (typeof profileVisibilities)[number];
export type ProfileAccent = (typeof profileAccents)[number];
export type ProfileTheme = (typeof profileThemes)[number];
export type CampusMemberScope = (typeof campusMemberScopes)[number];

export function resolveProfileTheme(value: unknown): ProfileTheme {
  if (value === "warm" || value === "bright") return "light";
  return value === "dark" || value === "dim" || value === "light" ? value : "system";
}

export interface ProfileDetails {
  fullName: string;
  status: string;
  bio: string;
  course: string;
  career: string;
  avatar: AvatarStyle;
  photo?: string;
  bannerVersion?: string;
  visibility: ProfileVisibility;
  accent: ProfileAccent;
  theme: ProfileTheme;
}
