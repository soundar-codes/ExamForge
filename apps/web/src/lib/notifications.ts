import { prisma } from "@exam/db";
import { publishRealtimeEvent } from "@/lib/queue";

export interface CreateUserNotificationInput {
  userId: string;
  examId?: string | null;
  senderId?: string | null;
  title: string;
  type: string;
  message: string;
  link?: string | null;
  dedupeKey?: string | null;
}

export async function createNotificationForUser(input: CreateUserNotificationInput) {
  const data = {
    userId: input.userId,
    examId: input.examId ?? null,
    senderId: input.senderId ?? null,
    title: input.title,
    type: input.type,
    message: input.message,
    link: input.link ?? null,
    dedupeKey: input.dedupeKey ?? null,
  };

  const notif = input.dedupeKey
    ? await prisma.notification.upsert({
        where: { dedupeKey: input.dedupeKey },
        update: {
          title: input.title,
          message: input.message,
          link: input.link ?? null,
        },
        create: data,
      })
    : await prisma.notification.create({ data });

  await publishRealtimeEvent(`user:${input.userId}`, "notification:new", {
    id: notif.id,
    title: notif.title,
    type: notif.type,
    message: notif.message,
    link: notif.link,
    examId: notif.examId,
    isRead: notif.isRead,
    createdAt: notif.createdAt.toISOString(),
  }).catch(() => {});

  return notif;
}

export async function notifyEnrolledStudents(params: {
  examId: string;
  senderId?: string | null;
  title: string;
  type: string;
  message: string;
  link?: string | null;
  dedupePrefix?: string;
  studentIds?: string[];
}) {
  const enrollments = await prisma.examStudent.findMany({
    where: {
      examId: params.examId,
      ...(params.studentIds?.length ? { studentId: { in: params.studentIds } } : {}),
    },
    include: {
      student: { select: { userId: true } },
    },
  });

  const userIds = Array.from(
    new Set(enrollments.map((e) => e.student?.userId).filter((id): id is string => Boolean(id)))
  );

  await Promise.all(
    userIds.map((userId) =>
      createNotificationForUser({
        userId,
        examId: params.examId,
        senderId: params.senderId ?? null,
        title: params.title,
        type: params.type,
        message: params.message,
        link: params.link ?? `/student/exam/${params.examId}`,
        dedupeKey: params.dedupePrefix ? `${params.dedupePrefix}:${params.examId}:${userId}` : null,
      }).catch(() => null)
    )
  );
}
