export const campusRooms = [
  { id: "announcements", title: "Campus announcements", description: "Updates from CampusFind administrators." },
  { id: "study", title: "Study", description: "Ask about classes, find a study partner or share a study group." },
  { id: "campus-life", title: "Campus Life", description: "Talk about campus events, clubs and everyday student life." },
  { id: "lost-found-tips", title: "Lost & Found Tips", description: "Share recovery tips and direct people to campus pickup desks." },
] as const;

export const campusRoomIds = ["study", "campus-life", "lost-found-tips", "announcements"] as const;
export type CampusRoomId = typeof campusRoomIds[number];

export const defaultChatPreferences = {
  typing: true,
  readReceipts: false,
  shareProfile: false,
  muted: false,
};

export type ChatPreferences = typeof defaultChatPreferences;
