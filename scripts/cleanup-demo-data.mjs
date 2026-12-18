#!/usr/bin/env node
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const confirmed = process.argv.includes("--confirm");

const TEST_TITLE_PREFIXES = [
  "P52 Chrome",
  "Browser Acceptance",
  "Audit E2E",
  "Strict Proctor",
  "Java Sandbox Audit",
  "Coding Problem ",
  "SQL Query ",
  "Python Basics MCQ ",
  "XLSX SQL Q",
];

async function main() {
  const candidateExams = await prisma.exam.findMany({
    where: {
      deletedAt: null,
      OR: TEST_TITLE_PREFIXES.map((p) => ({ title: { startsWith: p } })),
    },
    select: { id: true, title: true, status: true },
  });

  const candidateQuestions = await prisma.question.findMany({
    where: {
      deletedAt: null,
      OR: TEST_TITLE_PREFIXES.map((p) => ({ title: { startsWith: p } })),
    },
    select: { id: true, title: true },
  });

  console.log(`Found ${candidateExams.length} leftover test exams and ${candidateQuestions.length} leftover test questions.`);
  if (!confirmed) {
    console.log("Dry-run only. Re-run with --confirm to soft-archive these confirmed test artifacts (genuine attempts & audit logs are preserved).");
    return;
  }

  const now = new Date();
  if (candidateExams.length > 0) {
    await prisma.exam.updateMany({
      where: { id: { in: candidateExams.map((e) => e.id) } },
      data: { deletedAt: now },
    });
  }
  if (candidateQuestions.length > 0) {
    await prisma.question.updateMany({
      where: { id: { in: candidateQuestions.map((q) => q.id) } },
      data: { deletedAt: now },
    });
  }

  console.log(`Soft-archived ${candidateExams.length} test exams and ${candidateQuestions.length} test questions.`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
