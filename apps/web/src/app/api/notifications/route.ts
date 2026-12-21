import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@exam/db";
import { getSessionUser } from "@/lib/auth";

export async function GET() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  let enrolledExamIds: string[] = [];
  if (user.studentId) {
    const enrollments = await prisma.examStudent.findMany({
      where: { studentId: user.studentId },
      select: { examId: true },
    });
    enrolledExamIds = enrollments.map((e) => e.examId);
  }

  const notifications = await prisma.notification.findMany({
    where: {
      OR: [
        { userId: user.sub },
        ...(enrolledExamIds.length > 0
          ? [{ userId: null, examId: { in: enrolledExamIds } }]
          : []),
      ],
    },
    include: { exam: { select: { title: true } } },
    orderBy: { createdAt: "desc" },
    take: 30,
  });

  const items = notifications.map((n) => ({
    id: n.id,
    title: n.title && n.title !== "Notification" ? n.title : n.exam?.title || "Notification",
    type: n.type,
    message: n.message,
    link: n.link || (n.examId ? `/student/exam/${n.examId}` : null),
    examId: n.examId,
    isRead: n.isRead,
    readAt: n.readAt,
    createdAt: n.createdAt,
  }));

  const unreadCount = items.filter((n) => !n.isRead).length;
  return NextResponse.json({ notifications: items, unreadCount });
}

export async function PATCH(req: NextRequest) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  const notificationId = typeof body?.notificationId === "string" ? body.notificationId : null;
  const markAll = body?.markAll === true;
  const now = new Date();

  if (notificationId) {
    const target = await prisma.notification.findUnique({
      where: { id: notificationId },
      select: { id: true, userId: true, examId: true },
    });
    if (!target) {
      return NextResponse.json({ error: "Notification not found" }, { status: 404 });
    }
    if (target.userId && target.userId !== user.sub) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    await prisma.notification.update({
      where: { id: notificationId },
      data: { isRead: true, readAt: now },
    });
    return NextResponse.json({ ok: true });
  }

  if (markAll) {
    await prisma.notification.updateMany({
      where: { userId: user.sub, isRead: false },
      data: { isRead: true, readAt: now },
    });
    return NextResponse.json({ ok: true });
  }

  return NextResponse.json({ error: "Provide notificationId or markAll: true" }, { status: 400 });
}
