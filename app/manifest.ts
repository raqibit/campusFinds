import type { MetadataRoute } from "next";
import { campusFindTagline, campusName } from "@/lib/campus";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "CampusFind",
    short_name: "CampusFind",
    id: "/",
    scope: "/",
    lang: "en",
    description: `${campusFindTagline} at ${campusName}.`,
    start_url: "/",
    display: "standalone",
    background_color: "#f7f8f5",
    theme_color: "#141916",
    orientation: "portrait",
    icons: [
      { src: "/campusfind-icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/campusfind-icon-512.png", sizes: "512x512", type: "image/png" },
      {
        src: "/favicon.svg",
        sizes: "any",
        type: "image/svg+xml",
        purpose: "any",
      },
    ],
  };
}
