import type { Metadata, Viewport } from "next";
import { profileThemeStoragePrefix } from "@/server/src/config/profile-options";
import { sessionStorageKey } from "@/lib/api";
import { campusFindTagline, campusName } from "@/lib/campus";
import "./globals.css";
import "./campus-theme.css";
import "./forum.css";
import "./discovery.css";
import "./recovery.css";
import "./chat.css";
import "./campus-status.css";
import "./profile.css";
import "./campus-people.css";
import "./study.css";

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000"),
  title: `CampusFind | ${campusName}`,
  description: `Search, report and recover lost items at ${campusName}.`,
  openGraph: {
    title: `CampusFind | ${campusFindTagline}`,
    description: "Report, match and safely recover lost items on campus.",
    images: ["/og.png"],
  },
  twitter: {
    card: "summary_large_image",
    title: `CampusFind | ${campusFindTagline}`,
    description: "Report, match and safely recover lost items on campus.",
    images: ["/og.png"],
  },
  icons: {
    apple: "/campusfind-icon-192.png",
    icon: "/favicon.svg",
    shortcut: "/favicon.svg",
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "CampusFind",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [{ media: "(prefers-color-scheme: light)", color: "#F7F8F5" }, { media: "(prefers-color-scheme: dark)", color: "#141916" }],
};

const restoreTheme = `try {
  let mode;
  try {
    const session = JSON.parse(localStorage.getItem(${JSON.stringify(sessionStorageKey)}) || "null");
    const accountId = session?.user?.id;
    if (typeof accountId === "string" && accountId) {
      mode = localStorage.getItem(${JSON.stringify(profileThemeStoragePrefix)} + accountId);
    }
  } catch {}
  document.documentElement.dataset.theme = ["light", "dark", "dim"].includes(mode) ? mode : (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
} catch {}`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: restoreTheme }} /></head>
      <body className="antialiased">{children}</body>
    </html>
  );
}
