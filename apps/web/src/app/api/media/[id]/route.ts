import { NextRequest, NextResponse } from "next/server";
import { prisma, Role } from "@exam/db";
import { getSessionUser } from "@/lib/auth";
import { readMediaBuffer } from "@/lib/media-security";

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  const media = await prisma.questionMedia.findUnique({ where: { id } });
  if (!media) return NextResponse.json({ error: "Media not found" }, { status: 404 });

  if (user.role === Role.STUDENT) {
    if (!media.staffApproved) {
      return NextResponse.json({ error: "Media is not approved for student viewing" }, { status: 403 });
    }
    const now = new Date();
    const activeEnrollment = await prisma.examStudent.findFirst({
      where: {
        studentId: user.studentId!,
        exam: {
          deletedAt: null,
          OR: [{ status: "LIVE" }, { isPractice: true }, { status: "SCHEDULED", startTime: { lte: now } }],
          examQuestions: { some: { questionId: media.questionId } },
        },
      },
      include: { exam: { select: { isPractice: true } } },
    });

    if (!activeEnrollment) {
      return NextResponse.json({ error: "Media access denied before exam start" }, { status: 403 });
    }
    if (media.isSolutionRevealing && !activeEnrollment.exam.isPractice) {
      return NextResponse.json({ error: "Solution-revealing media is hidden during official exams" }, { status: 403 });
    }
  }

  const buf = readMediaBuffer(media.storageKey);
  if (!buf) return NextResponse.json({ error: "Media file missing from storage" }, { status: 404 });

  return new NextResponse(new Uint8Array(buf), {
    headers: {
      "Content-Type": media.mimeType,
      "Content-Length": String(buf.length),
      "Cache-Control": "private, max-age=3600",
      "X-Content-Type-Options": "nosniff",
      ...(media.mimeType === "image/svg+xml"
        ? { "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'" }
        : {}),
    },
  });
}
