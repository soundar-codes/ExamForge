import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import bcrypt from "bcryptjs";
import { prisma, Role } from "@exam/db";
import { requireRole, assertExamAccess } from "@/lib/auth";
import { publishRealtimeEvent } from "@/lib/queue";

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRole([Role.TEACHER, Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { id } = await params;
  const access = await assertExamAccess(id, auth.user!);
  if (access.error) return NextResponse.json({ error: access.error }, { status: access.status });
  const enrolled = await prisma.examStudent.findMany({
    where: { examId: id },
    include: {
      student: {
        include: { user: { select: { email: true, fullName: true } } },
      },
    },
    orderBy: [{ student: { user: { fullName: "asc" } } }, { student: { rollNumber: "asc" } }],
  });

  enrolled.sort((a, b) => {
    const byName = a.student.user.fullName.localeCompare(b.student.user.fullName, undefined, { sensitivity: "base" });
    if (byName !== 0) return byName;
    return (a.student.rollNumber || "").localeCompare(b.student.rollNumber || "", undefined, { sensitivity: "base" });
  });

  return NextResponse.json({ students: enrolled });
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRole([Role.TEACHER, Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { id: examId } = await params;
  const access = await assertExamAccess(examId, auth.user!);
  if (access.error) return NextResponse.json({ error: access.error }, { status: access.status });
  const body = await req.json().catch(() => null);
  const rows: { email: string; fullName?: string; department?: string; yearOfStudy?: number }[] =
    Array.isArray(body?.students) ? body.students : [];

  if (rows.length === 0) {
    return NextResponse.json({ error: "No students provided" }, { status: 400 });
  }

  const credentials: { email: string; fullName: string; password: string; accessCode: string }[] = [];

  for (const r of rows) {
    const email = r.email.toLowerCase().trim();
    let user = await prisma.user.findUnique({
      where: { email },
      include: { student: true },
    });

    const plainPass = crypto.randomBytes(4).toString("hex");
    if (!user) {
      const passwordHash = await bcrypt.hash(plainPass, 10);
      user = await prisma.user.create({
        data: {
          email,
          fullName: r.fullName || email.split("@")[0],
          passwordHash,
          role: Role.STUDENT,
          student: {
            create: {
              department: r.department || "CSE",
              yearOfStudy: r.yearOfStudy || 1,
            },
          },
        },
        include: { student: true },
      });
    }

    if (!user.student) continue;

    const accessCode = `EX-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
    await prisma.examStudent.upsert({
      where: { examId_studentId: { examId, studentId: user.student.id } },
      update: {},
      create: {
        examId,
        studentId: user.student.id,
        accessCode,
      },
    });

    credentials.push({
      email,
      fullName: user.fullName,
      password: "(existing or " + plainPass + ")",
      accessCode,
    });

    await publishRealtimeEvent(`user:${user.id}`, "student:exam_updated", {
      examId,
      reason: "ENROLLED",
    }).catch(() => {});
  }

  return NextResponse.json({ credentials });
}
