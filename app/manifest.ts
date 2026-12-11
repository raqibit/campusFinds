import type { MetadataRoute } from "next";
import { campusFindTagline, campusName } from "@/lib/campus";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "CampusFind",
    short_name: "CampusFind",
    description: `${campusFindTagline} at ${campusName}.`,
    start_url: "/",
    display: "standalone",
    background_color: "#f8f7f4",
    theme_color: "#142749",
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
