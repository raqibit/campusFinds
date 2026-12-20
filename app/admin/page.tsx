import type { Metadata } from "next";
import Link from "next/link";
import { campusName } from "@/lib/campus";
import { webConfig } from "@/lib/client-config";
import { StaffWorkspace } from "./staff-workspace";
import "./workspace.css";

export const metadata: Metadata = {
  title: "Staff access · CampusFind",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function StaffPage() {
  return <main className="staff-space">
    <div className="staff-shell">
      <header className="staff-mast">
        <Link href="/" prefetch={false} className="staff-logo">CampusFind</Link>
        <span>{campusName}</span>
      </header>
      {webConfig.mode === "app" ? <StaffWorkspace /> : <section className="staff-box">
        <h1>Staff access is unavailable</h1>
        <p>Use the campus site when account services are available.</p>
      </section>}
    </div>
  </main>;
}
