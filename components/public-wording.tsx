import { useState } from "react";
import { request } from "@/lib/api";
import { directEnabled } from "@/lib/direct";

type Props = {
  type: "lost" | "found";
  title: string;
  location?: string;
  date?: string;
  onUse: (value: string) => void;
};

export function PublicWording({ type, title, location, date, onUse }: Props) {
  const subject = title.trim();
  const place = location?.trim();
  const day =
    date && Number.isFinite(Date.parse(date))
      ? new Date(date).toLocaleDateString("en-GB", { dateStyle: "medium", timeZone: "UTC" })
      : "";
  const facts = JSON.stringify([type, subject, place, day]);
  const [draft, setDraft] = useState<{ facts: string; placeFirst: boolean; hidden?: boolean }>();
  if (!subject || /@|\d{5,}/.test(subject + " " + (place ?? ""))) return null;
  const active = draft?.facts === facts;
  async function prepare() {
    setDraft({ facts, placeFirst: false });
    if (!directEnabled || !place || !navigator.onLine) return;
    try {
      const result = await request<{ data: string }>(
        "/cases/direct/wording",
        { method: "POST", body: JSON.stringify({ type, place: true, day: !!day }) },
        "",
      );
      if (result.data === "place")
        setDraft((prev) => (prev?.facts === facts && !prev.hidden ? { facts, placeFirst: true } : prev));
    } catch {
      /* The offline template is already visible. */
    }
  }
  if (!active)
    return (
      <button type="button" className="secondary-app-button" onClick={prepare}>
        Suggest public wording
      </button>
    );
  if (draft.hidden) return null;
  const wording =
    (draft.placeFirst && place ? "Near " + place + ", " + subject : subject) +
    " was " +
    type +
    (place && !draft.placeFirst ? " near " + place : "") +
    (day ? " on " + day : "") +
    ".";
  const discard = () => setDraft({ ...draft, hidden: true });
  return (
    <aside className="workflow-note">
      <p>Everyone can see the description you publish. Check names, numbers and identifying marks.</p>
      <p>{wording}</p>
      <button
        type="button"
        className="secondary-app-button"
        onClick={() => {
          onUse(wording);
          discard();
        }}
      >
        Use this wording
      </button>
      <button type="button" className="secondary-app-button" onClick={discard}>
        Discard
      </button>
    </aside>
  );
}
