import { NextRequest, NextResponse } from "next/server";
import { prisma, Role } from "@exam/db";
import { requireRole, assertExamAccess } from "@/lib/auth";
import { enrollTargetedStudentsForExam } from "@/lib/exam-eligibility";
import { z } from "zod";

const bulkExamSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("DUPLICATE"),
    examIds: z.array(z.string()).min(1),
  }),
  z.object({
    action: z.literal("SCHEDULE"),
    examIds: z.array(z.string()).min(1),
    startTime: z.string().datetime(),
    endTime: z.string().datetime(),
    status: z.enum(["DRAFT", "SCHEDULED", "LIVE", "ENDED"]).default("SCHEDULED"),
  }),
]);

export async function POST(req: NextRequest) {
  const auth = await requireRole([Role.TEACHER, Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const body = await req.json().catch(() => null);
  const parsed = bulkExamSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  const d = parsed.data;
  for (const id of d.examIds) {
    const access = await assertExamAccess(id, auth.user!);
    if (access.error) return NextResponse.json({ error: access.error }, { status: access.status });
  }

  if (d.action === "SCHEDULE") {
    const startTime = new Date(d.startTime);
    const endTime = new Date(d.endTime);
    if (endTime <= startTime) {
      return NextResponse.json({ error: "End time must be after start time" }, { status: 400 });
    }
    const res = await prisma.exam.updateMany({
      where: { id: { in: d.examIds } },
      data: {
        startTime,
        endTime,
        status: d.status,
      },
    });
    if (d.status === "SCHEDULED" || d.status === "LIVE") {
      await Promise.all(
        d.examIds.map((eid) => enrollTargetedStudentsForExam(eid, auth.user!.sub).catch(() => 0))
      );
    }
    return NextResponse.json({ updated: res.count });
  }

  // DUPLICATE
  let teacherId = auth.user!.teacherId;
  if (!teacherId) teacherId = (await prisma.teacher.findFirst())?.id;
  if (!teacherId) return NextResponse.json({ error: "Teacher required" }, { status: 400 });

  const duplicatedIds: string[] = [];
  for (const id of d.examIds) {
    const orig = await prisma.exam.findUnique({
      where: { id },
      include: { sections: { orderBy: { position: "asc" } }, examQuestions: true },
    });
    if (!orig) continue;

    const copy = await prisma.$transaction(async (tx) => {
      const created = await tx.exam.create({
        data: {
          title: `${orig.title} (Copy)`,
          examType: orig.examType,
          instructions: orig.instructions,
          startTime: orig.startTime,
          endTime: orig.endTime,
          durationMinutes: orig.durationMinutes,
          status: "DRAFT",
          isPractice: orig.isPractice,
          shuffleQuestions: orig.shuffleQuestions,
          shuffleOptions: orig.shuffleOptions,
          negativeMarking: orig.negativeMarking,
          allowedLanguages: orig.allowedLanguages,
          maxViolations: orig.maxViolations,
          proctoringConfig: orig.proctoringConfig ?? {},
          resultVisibility: orig.resultVisibility,
          passPercentage: orig.passPercentage,
          totalMarks: orig.totalMarks,
          examMode: orig.examMode,
          targetAllStudents: orig.targetAllStudents,
          targetDepartment: orig.targetDepartment,
          targetYear: orig.targetYear,
          targetSection: orig.targetSection,
          createdByTeacherId: teacherId!,
        },
      });

      const secMap = new Map<string, string>();
      for (const s of orig.sections) {
        const ns = await tx.section.create({
          data: {
            examId: created.id,
            title: s.title,
            instructions: s.instructions,
            durationMinutes: s.durationMinutes,
            marks: s.marks,
            negativeMarking: s.negativeMarking,
            allowSkip: s.allowSkip,
            allowRevisit: s.allowRevisit,
            position: s.position,
          },
        });
        secMap.set(s.id, ns.id);
      }

      if (orig.examQuestions.length > 0) {
        await tx.examQuestion.createMany({
          data: orig.examQuestions.map((eq) => ({
            examId: created.id,
            sectionId: eq.sectionId ? secMap.get(eq.sectionId) ?? null : null,
            questionId: eq.questionId,
            position: eq.position,
            marks: eq.marks,
          })),
        });
      }
      return created;
    });
    duplicatedIds.push(copy.id);
  }

  return NextResponse.json({ duplicated: duplicatedIds.length, ids: duplicatedIds }, { status: 201 });
}
