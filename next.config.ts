import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  env: {
    NEXT_PUBLIC_CAMPUS_NAME: process.env.CAMPUS_NAME || "University of Ibadan",
    NEXT_PUBLIC_CAMPUS_SHORT_NAME: (process.env.CAMPUS_SHORT_NAME || "UI").toUpperCase(),
    NEXT_PUBLIC_CAMPUS_EMAIL_DOMAIN: process.env.CAMPUS_EMAIL_DOMAIN || "ui.edu.ng",
  },
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(self)" },
        ],
      },
    ];
  },
};

export default nextConfig;
