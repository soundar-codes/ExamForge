import { NextResponse } from "next/server";
import { clearAuthCookies, getSessionUser } from "@/lib/auth";
import { prisma } from "@exam/db";

export async function POST() {
  const user = await getSessionUser();
  if (user?.role === "STUDENT" && user.studentId) {
    const activeAttempt = await prisma.attempt.findFirst({
      where: {
        studentId: user.studentId,
        isLocked: false,
        status: "IN_PROGRESS",
        expiresAt: { gt: new Date() },
      },
      select: { id: true },
    });
    if (activeAttempt) {
      return NextResponse.json(
        { error: "Logout is disabled while an exam attempt is active." },
        { status: 403 }
      );
    }
  }
  if (user) {
    await prisma.user.update({
      where: { id: user.sub },
      data: { activeSessionId: null },
    }).catch(() => {});
  }
  await clearAuthCookies();
  return NextResponse.json({ ok: true });
}
