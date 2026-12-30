import type { NextConfig } from "next";
import path from "node:path";

const nextConfig: NextConfig = {
  outputFileTracingRoot: path.resolve(process.cwd(), "../.."),
  outputFileTracingIncludes: {
    "/*": [
      "../../node_modules/.pnpm/@prisma+client@*/node_modules/.prisma/client/**",
      "../../node_modules/.pnpm/pdf-parse@*/**",
      "../../node_modules/.pnpm/pdfjs-dist@*/**",
    ],
  },
  transpilePackages: ["@exam/shared", "@exam/db"],
  serverExternalPackages: ["pdf-parse", "pdfjs-dist", "mammoth", "xlsx"],
  async headers() {
    return [
      {
        source: "/((?!java-sandbox\\.html$).*)",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(self), microphone=(self), fullscreen=(self)" },
        ],
      },
      {
        source: "/java-sandbox.html",
        headers: [
          { key: "Content-Security-Policy", value: "frame-ancestors 'self' http://127.0.0.1:* http://localhost:* https://*.vercel.app" },
          { key: "X-Content-Type-Options", value: "nosniff" },
        ],
      },
    ];
  },
};

export default nextConfig;
