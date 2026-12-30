import { AttemptStatus } from "@prisma/client";
import { prisma } from "./index";

export type FinalizationReason = "MANUAL" | "TIMEOUT" | "VIOLATIONS" | "FORCE_END";

export async function finalizeAttemptById(
  attemptId: string,
  reason: FinalizationReason = "TIMEOUT",
  actorUserId?: string
) {
  const existing = await prisma.attempt.findUnique({
    where: { id: attemptId },
    include: {
      exam: true,
      student: { select: { userId: true } },
    },
  });

  if (!existing) return null;

  if (existing.isLocked) {
    return {
      attempt: existing,
      alreadySubmitted: true,
      studentUserId: existing.student.userId,
    };
  }

  const txResult = await prisma.$transaction(async (tx) => {
    // Serialize finalization with durable submission acceptance.
    await tx.$queryRaw`SELECT id FROM attempts WHERE id = ${attemptId} FOR UPDATE`;
    const now = new Date();
    const targetStatus: AttemptStatus =
      reason === "TIMEOUT" || now.getTime() > existing.expiresAt.getTime()
        ? "AUTO_SUBMITTED_TIMEOUT"
        : reason === "VIOLATIONS"
        ? "AUTO_SUBMITTED_VIOLATIONS"
        : "SUBMITTED";
    const lockRes = await tx.attempt.updateMany({
      where: { id: attemptId, isLocked: false },
      data: {
        isLocked: true,
        status: targetStatus,
        securityState: targetStatus === "AUTO_SUBMITTED_VIOLATIONS" ? "TERMINATED" : "COMPLETED",
        securityReason: null,
        suspendedAt: null,
        submittedAt: now,
        finalizedAt: now,
        finalizationReason: reason,
      },
    });

    if (lockRes.count === 0) {
      const locked = await tx.attempt.findUnique({ where: { id: attemptId } });
      return { attempt: locked, alreadySubmitted: true };
    }

    const answers = await tx.answer.findMany({
      where: { attemptId },
      include: {
        question: {
          include: { mcqOptions: true },
        },
      },
    });

    let totalScore = 0;

    for (const ans of answers) {
      const q = ans.question;
      if (q.type === "MCQ_SINGLE" || q.type === "MCQ_MULTI") {
        const correctIds = q.mcqOptions.filter((o) => o.isCorrect).map((o) => o.id).sort();
        const selected = [...ans.selectedOptionIds].sort();
        const isExactMatch =
          correctIds.length > 0 &&
          correctIds.length === selected.length &&
          correctIds.every((id, i) => id === selected[i]);

        const score =
          selected.length === 0
            ? 0
            : isExactMatch
            ? ans.maxScore
            : existing.exam.negativeMarking
            ? -q.negativeMarks
            : 0;

        await tx.answer.update({
          where: { id: ans.id },
          data: { score, isCorrect: isExactMatch, answered: selected.length > 0 },
        });
        totalScore += score;
      } else if (q.type === "SHORT_ANSWER") {
        const expected = (q.expectedShortAnswer || "").trim().toLowerCase();
        const actual = (ans.textAnswer || "").trim().toLowerCase();
        const isCorrect = Boolean(expected && actual === expected);
        const score = isCorrect ? ans.maxScore : 0;
        await tx.answer.update({
          where: { id: ans.id },
          data: { score, isCorrect, answered: actual.length > 0 },
        });
        totalScore += score;
      } else {
        totalScore += ans.overrideScore ?? ans.score;
      }
    }

    const updated = await tx.attempt.update({
      where: { id: attemptId },
      data: { totalScore },
    });

    await tx.auditLog.create({
      data: {
        actorId: actorUserId ?? existing.student.userId,
        action:
          targetStatus === "AUTO_SUBMITTED_TIMEOUT"
            ? "ATTEMPT_AUTO_SUBMITTED_TIMEOUT"
            : "ATTEMPT_FINALIZED",
        entityType: "attempt",
        entityId: attemptId,
        metadata: {
          examId: existing.examId,
          reason,
          status: targetStatus,
          totalScore,
        },
      },
    });

    return { attempt: updated, alreadySubmitted: false };
  });

  return {
    ...txResult,
    studentUserId: existing.student.userId,
  };
}
