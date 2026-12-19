import { request } from "@/lib/api";

export type StaffRole = "owner" | "security" | "admin";
export const roles = { owner: "Project owner", security: "Security officer", admin: "Administrator" };

export interface Appointment {
  id: string;
  email: string;
  role: StaffRole;
  state: "sending" | "pending" | "active" | "expired" | "failed" | "revoked";
  version: number;
  inviteExpiresAt?: string;
  accessUntil?: string;
  sentAt: string;
}

export interface Access {
  email: string;
  owner: boolean;
  grant: Appointment | null;
  unlockedUntil: string | null;
  remainingMs: number;
  studentReview: boolean;
}

export interface Team {
  members: Appointment[];
  hasMore: boolean;
  events: { id: string; action: string; target: string; reason?: string; time: string }[];
}

export function staffRead<T>(path: string, signal?: AbortSignal) {
  return request<{ data: T }>("/staff/" + path, { signal }).then(result => result.data);
}

export function staffAction<T = void>(path: string, body: unknown, method = "POST") {
  return request<{ data: T } | null>("/staff/" + path, { method, body: JSON.stringify(body) }).then(result => result?.data);
}

export function message(issue: unknown) {
  return issue instanceof Error ? issue.message : "CampusFind could not complete that action. Please retry.";
}
export const dateLabel = (value: string) => new Date(value).toLocaleString("en-NG", {
  timeZone: "Africa/Lagos", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit",
});
