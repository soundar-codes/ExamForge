import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { prisma } from "@exam/db";
import {
  REFRESH_COOKIE,
  verifyRefreshToken,
  signAccessToken,
  signRefreshToken,
  setAuthCookies,
} from "@/lib/auth";

export async function POST() {
  const cookieStore = await cookies();
  const token = cookieStore.get(REFRESH_COOKIE)?.value;
  if (!token) {
    return NextResponse.json({ error: "No refresh token" }, { status: 401 });
  }

  const payload = await verifyRefreshToken(token);
  if (!payload) {
    return NextResponse.json({ error: "Invalid refresh token" }, { status: 401 });
  }

  const user = await prisma.user.findUnique({ where: { id: payload.sub } });
  if (!user || !user.isActive || user.deletedAt || user.activeSessionId !== payload.sid) {
    return NextResponse.json({ error: "Session invalidated" }, { status: 401 });
  }

  const newPayload = {
    sub: user.id,
    email: user.email,
    role: user.role,
    fullName: user.fullName,
    sid: payload.sid,
  };

  const accessToken = await signAccessToken(newPayload);
  const refreshToken = await signRefreshToken(newPayload);
  await setAuthCookies(accessToken, refreshToken);

  return NextResponse.json({ ok: true });
}
