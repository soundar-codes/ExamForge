import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  transpilePackages: ["@exam/shared", "@exam/db"],
  serverExternalPackages: ["pdf-parse", "pdfjs-dist", "mammoth", "xlsx"],
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(self), microphone=(self), fullscreen=(self)" },
        ],
      },
    ];
  },
};

export default nextConfig;
