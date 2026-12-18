import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { jwtVerify } from "jose";

const ACCESS_SECRET = new TextEncoder().encode(
  process.env.JWT_ACCESS_SECRET || "dev-access-secret-change-in-production-min-32-chars"
);

const ROLE_PREFIXES: Record<string, string[]> = {
  "/api/admin/exams": ["ADMIN", "TEACHER"],
  "/api/admin/proctor": ["ADMIN", "TEACHER"],
  "/admin": ["ADMIN"],
  "/api/admin": ["ADMIN"],
  "/teacher": ["TEACHER", "ADMIN"],
  "/api/teacher": ["TEACHER", "ADMIN"],
  "/student": ["STUDENT"],
  "/api/student": ["STUDENT"],
};

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  const matchedPrefix = Object.keys(ROLE_PREFIXES).find((p) => pathname.startsWith(p));
  if (!matchedPrefix) {
    return NextResponse.next();
  }

  const token = request.cookies.get("exam_access_token")?.value;
  if (!token) {
    if (pathname.startsWith("/api/")) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    return NextResponse.redirect(new URL("/login", request.url));
  }

  try {
    const { payload } = await jwtVerify(token, ACCESS_SECRET);
    const role = String(payload.role || "");
    const allowed = ROLE_PREFIXES[matchedPrefix];
    if (!allowed.includes(role)) {
      if (pathname.startsWith("/api/")) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
      const home = role === "ADMIN" ? "/admin" : role === "TEACHER" ? "/teacher" : "/student";
      return NextResponse.redirect(new URL(home, request.url));
    }
    return NextResponse.next();
  } catch {
    if (pathname.startsWith("/api/")) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    return NextResponse.redirect(new URL("/login", request.url));
  }
}

export const config = {
  matcher: [
    "/admin/:path*",
    "/teacher/:path*",
    "/student/:path*",
    "/api/admin/:path*",
    "/api/teacher/:path*",
    "/api/student/:path*",
  ],
};
