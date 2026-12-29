import type { Metadata, Viewport } from "next";
import { profileThemeStoragePrefix } from "@/server/src/config/profile-options";
import { sessionStorageKey } from "@/lib/api";
import { indexPublicSite, siteDescription, siteOrigin, siteTitle } from "@/lib/site-config";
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

const socialImage = siteOrigin ? new URL("/og.png", siteOrigin).href : undefined;

export const metadata: Metadata = {
  title: siteTitle,
  description: siteDescription,
  applicationName: "CampusFind",
  robots: { index: indexPublicSite, follow: indexPublicSite },
  ...(siteOrigin && { metadataBase: new URL(siteOrigin), alternates: { canonical: "/" } }),
  ...(socialImage && {
    openGraph: {
      type: "website",
      locale: "en_NG",
      siteName: "CampusFind",
      title: siteTitle,
      description: siteDescription,
      url: "/",
      images: [{ url: socialImage, width: 1693, height: 929, alt: "CampusFind campus lost and found" }],
    },
    twitter: { card: "summary_large_image", title: siteTitle, description: siteDescription, images: [socialImage] },
  }),
  icons: {
    apple: "/campusfind-icon-192.png",
    icon: [
      { url: "/favicon.ico?v=2", type: "image/x-icon" },
      { url: "/favicon.svg?v=2", type: "image/svg+xml", sizes: "any" },
    ],
    shortcut: "/favicon.ico?v=2",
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
  interactiveWidget: "resizes-content",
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
