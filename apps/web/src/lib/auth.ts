import { SignJWT, jwtVerify } from "jose";
import { cookies } from "next/headers";
import { prisma, Role } from "@exam/db";

const ACCESS_SECRET = new TextEncoder().encode(
  process.env.JWT_ACCESS_SECRET || "dev-access-secret-change-in-production-min-32-chars"
);
const REFRESH_SECRET = new TextEncoder().encode(
  process.env.JWT_REFRESH_SECRET || "dev-refresh-secret-change-in-production-min-32-chars"
);

export const ACCESS_COOKIE = "exam_access_token";
export const REFRESH_COOKIE = "exam_refresh_token";

export interface AuthPayload {
  sub: string;
  email: string;
  role: Role;
  fullName: string;
  sid: string;
}

export async function signAccessToken(payload: AuthPayload): Promise<string> {
  return new SignJWT({ ...payload })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(process.env.JWT_ACCESS_EXPIRES_IN || "15m")
    .sign(ACCESS_SECRET);
}

export async function signRefreshToken(payload: AuthPayload): Promise<string> {
  return new SignJWT({ ...payload })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(process.env.JWT_REFRESH_EXPIRES_IN || "7d")
    .sign(REFRESH_SECRET);
}

export async function verifyAccessToken(token: string): Promise<AuthPayload | null> {
  try {
    const { payload } = await jwtVerify(token, ACCESS_SECRET);
    return payload as unknown as AuthPayload;
  } catch {
    return null;
  }
}

export async function verifyRefreshToken(token: string): Promise<AuthPayload | null> {
  try {
    const { payload } = await jwtVerify(token, REFRESH_SECRET);
    return payload as unknown as AuthPayload;
  } catch {
    return null;
  }
}

export async function getSessionUser(): Promise<(AuthPayload & { teacherId?: string; studentId?: string; mustChangePassword?: boolean }) | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(ACCESS_COOKIE)?.value;
  if (!token) return null;

  const payload = await verifyAccessToken(token);
  if (!payload) return null;

  const user = await prisma.user.findUnique({
    where: { id: payload.sub },
    select: {
      id: true,
      isActive: true,
      deletedAt: true,
      mustChangePassword: true,
      activeSessionId: true,
      role: true,
      email: true,
      fullName: true,
      teacher: { select: { id: true } },
      student: { select: { id: true } },
    },
  });

  if (!user || !user.isActive || user.deletedAt) return null;
  if (payload.sid && user.activeSessionId !== payload.sid) return null;

  return {
    sub: user.id,
    email: user.email,
    role: user.role,
    fullName: user.fullName,
    sid: payload.sid,
    mustChangePassword: user.mustChangePassword,
    teacherId: user.teacher?.id,
    studentId: user.student?.id,
  };
}

export async function requireRole(roles: Role[]) {
  const user = await getSessionUser();
  if (!user) {
    return { error: "Unauthorized", status: 401 as const, user: null };
  }
  if (!roles.includes(user.role)) {
    return { error: "Forbidden", status: 403 as const, user: null };
  }
  if (user.role === Role.STUDENT && user.mustChangePassword) {
    return { error: "Password change required before accessing the examination portal.", status: 403 as const, user: null };
  }
  return { error: null, status: 200 as const, user };
}

export async function assertExamAccess(examId: string, user: NonNullable<Awaited<ReturnType<typeof getSessionUser>>>) {
  const exam = await prisma.exam.findUnique({
    where: { id: examId },
    select: { id: true, createdByTeacherId: true },
  });
  if (!exam) return { error: "Exam not found", status: 404 as const };
  if (user.role === Role.TEACHER && exam.createdByTeacherId !== user.teacherId) {
    return { error: "Forbidden", status: 403 as const };
  }
  return { error: null, status: 200 as const };
}

export async function setAuthCookies(accessToken: string, refreshToken: string) {
  const cookieStore = await cookies();
  const isProd = process.env.NODE_ENV === "production";
  cookieStore.set(ACCESS_COOKIE, accessToken, {
    httpOnly: true,
    sameSite: "lax",
    secure: isProd,
    path: "/",
    maxAge: 60 * 15,
  });
  cookieStore.set(REFRESH_COOKIE, refreshToken, {
    httpOnly: true,
    sameSite: "lax",
    secure: isProd,
    path: "/",
    maxAge: 60 * 60 * 24 * 7,
  });
}

export async function clearAuthCookies() {
  const cookieStore = await cookies();
  cookieStore.delete(ACCESS_COOKIE);
  cookieStore.delete(REFRESH_COOKIE);
}
