import { NextRequest, NextResponse } from "next/server";
import { prisma, Role } from "@exam/db";
import { requireRole, assertExamAccess } from "@/lib/auth";
import { computeTokenSimilarity, computeTextSimilarity, extractMatchedLines } from "@/lib/risk";

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRole([Role.ADMIN, Role.TEACHER]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { id: examId } = await params;
  const access = await assertExamAccess(examId, auth.user!);
  if (access.error) return NextResponse.json({ error: access.error }, { status: access.status });
  const body = await req.json().catch(() => ({}));
  const threshold = Number(body?.threshold ?? 0.75);

  const submissions = await prisma.codeSubmission.findMany({
    where: { attempt: { examId }, verdict: "Accepted" },
    orderBy: { submittedAt: "desc" },
  });

  // Keep latest accepted submission per (questionId, attemptId)
  const byQuestion = new Map<string, typeof submissions>();
  const seenAttemptQ = new Set<string>();

  for (const s of submissions) {
    const key = `${s.questionId}:${s.attemptId}`;
    if (seenAttemptQ.has(key)) continue;
    seenAttemptQ.add(key);
    const list = byQuestion.get(s.questionId) ?? [];
    list.push(s);
    byQuestion.set(s.questionId, list);
  }

  await prisma.plagiarismMatch.deleteMany({ where: { examId } });
  const matches: { examId: string; questionId: string; submissionAId: string; submissionBId: string; similarity: number }[] = [];
  const matchDetails: { submissionAId: string; submissionBId: string; similarity: number; matchedSections: string[] }[] = [];

  for (const [questionId, subs] of byQuestion.entries()) {
    for (let i = 0; i < subs.length; i++) {
      for (let j = i + 1; j < subs.length; j++) {
        const sim = computeTokenSimilarity(subs[i].code, subs[j].code);
        if (sim >= threshold) {
          matches.push({
            examId,
            questionId,
            submissionAId: subs[i].id,
            submissionBId: subs[j].id,
            similarity: sim,
          });
          matchDetails.push({
            submissionAId: subs[i].id,
            submissionBId: subs[j].id,
            similarity: sim,
            matchedSections: extractMatchedLines(subs[i].code, subs[j].code),
          });
        }
      }
    }
  }

  if (matches.length > 0) {
    await prisma.plagiarismMatch.createMany({ data: matches });
  }

  // Also check short-answer text similarity across attempts
  const textAnswers = await prisma.answer.findMany({
    where: { attempt: { examId }, textAnswer: { not: null } },
    select: { id: true, attemptId: true, questionId: true, textAnswer: true },
  });
  const textByQ = new Map<string, typeof textAnswers>();
  for (const ta of textAnswers) {
    if (!ta.textAnswer || ta.textAnswer.trim().length < 15) continue;
    const list = textByQ.get(ta.questionId) ?? [];
    list.push(ta);
    textByQ.set(ta.questionId, list);
  }
  const textMatches: { questionId: string; attemptAId: string; attemptBId: string; similarity: number }[] = [];
  for (const [qId, list] of textByQ.entries()) {
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const sim = computeTextSimilarity(list[i].textAnswer!, list[j].textAnswer!);
        if (sim >= threshold) {
          textMatches.push({ questionId: qId, attemptAId: list[i].attemptId, attemptBId: list[j].attemptId, similarity: sim });
        }
      }
    }
  }

  return NextResponse.json({
    count: matches.length,
    matches,
    matchDetails,
    textMatches,
    disclaimer: "Similarity scores are manual review signals only and do not constitute proof of AI usage or misconduct.",
  });
}
