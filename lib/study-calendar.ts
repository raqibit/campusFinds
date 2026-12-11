import type { ApiStudyGroup } from "@/lib/api";

const calendarTime = (date: Date) => date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
const calendarText = (value: string) => value.replace(/\\/g, "\\\\").replace(/\r\n|\r|\n/g, "\\n").replace(/[;,]/g, "\\$&");

function foldCalendarLine(line: string) {
  const encoder = new TextEncoder();
  let bytes = 0;
  let folded = "";
  for (const char of line) {
    const size = encoder.encode(char).length;
    if (bytes + size > 75) { folded += "\r\n "; bytes = 1; }
    folded += char;
    bytes += size;
  }
  return folded;
}

export function studyGroupCalendar(group: ApiStudyGroup, generatedAt = new Date()) {
  return [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//CampusFind//Study Groups//EN", "BEGIN:VEVENT",
    `UID:${group.id}@campusfind.study`, `DTSTAMP:${calendarTime(generatedAt)}`,
    `DTSTART:${calendarTime(new Date(group.scheduledFor))}`, `SEQUENCE:${group.revision}`,
    `SUMMARY:${calendarText(group.title)}`, `DESCRIPTION:${calendarText(group.course)}`,
    `LOCATION:${calendarText(group.location)}`, "END:VEVENT", "END:VCALENDAR", "",
  ].map(foldCalendarLine).join("\r\n");
}

export function downloadStudyGroupCalendar(group: ApiStudyGroup) {
  const url = URL.createObjectURL(new Blob([studyGroupCalendar(group)], { type: "text/calendar;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `campusfind-study-${group.id}.ics`;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
