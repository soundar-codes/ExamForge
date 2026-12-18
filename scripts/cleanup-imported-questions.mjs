import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { prisma } = require("../packages/db/dist/index.js");

const EXECUTE = process.argv.includes("--execute");

async function getCounts() {
  const importedOrE2eQuestions = await prisma.question.findMany({
    where: {
      examQuestions: { none: {} },
      answers: { none: {} },
      codeSubmissions: { none: {} },
    },
    select: { id: true, title: true },
  });

  const dependentQuestions = await prisma.question.count({
    where: {
      OR: [
        { examQuestions: { some: {} } },
        { answers: { some: {} } },
        { codeSubmissions: { some: {} } },
      ],
    },
  });

  return {
    toDelete: {
      questionsUnreferenced: importedOrE2eQuestions.length,
      testCasesForUnreferenced: await prisma.testCase.count({
        where: { questionId: { in: importedOrE2eQuestions.map((q) => q.id) } },
      }),
      mcqOptionsForUnreferenced: await prisma.mcqOption.count({
        where: { questionId: { in: importedOrE2eQuestions.map((q) => q.id) } },
      }),
      questionCodeTemplates: await prisma.codeTemplate.count({
        where: { scope: "QUESTION", questionId: { in: importedOrE2eQuestions.map((q) => q.id) } },
      }),
      importBatches: await prisma.importBatch.count(),
      platformImportItems: await prisma.platformImportItem.count(),
      platformImportJobs: await prisma.platformImportJob.count(),
      mcqImportJobs: await prisma.mcqImportJob.count(),
    },
    skippedDueToDependencies: dependentQuestions,
    preserved: {
      admins: await prisma.user.count({ where: { role: "ADMIN", deletedAt: null } }),
      teachers: await prisma.user.count({ where: { role: "TEACHER", deletedAt: null } }),
      students: await prisma.student.count({ where: { user: { deletedAt: null } } }),
      studentImportLogs: await prisma.studentImportLog.count(),
      nonQuestionCodeTemplates: await prisma.codeTemplate.count({ where: { scope: { not: "QUESTION" } } }),
      techNews: await prisma.techNews.count(),
      dailyLearningContent: await prisma.dailyLearningContent.count(),
      userFeedback: await prisma.userFeedback.count(),
    },
    questionIdsToDelete: importedOrE2eQuestions.map((q) => q.id),
  };
}

async function main() {
  const before = await getCounts();
  console.log("=== DRY-RUN / PRE-CLEANUP REPORT ===");
  console.log(JSON.stringify({ ...before, questionIdsToDelete: undefined }, null, 2));

  if (!EXECUTE) {
    console.log("\nDry-run complete. Pass --execute (after verified pg_dump backup) to delete.");
    await prisma.$disconnect();
    return;
  }

  const ids = before.questionIdsToDelete;
  const deleted = await prisma.$transaction(async (tx) => {
    const res = {};
    res.testCases = (await tx.testCase.deleteMany({ where: { questionId: { in: ids } } })).count;
    res.mcqOptions = (await tx.mcqOption.deleteMany({ where: { questionId: { in: ids } } })).count;
    res.questionCodeTemplates = (
      await tx.codeTemplate.deleteMany({ where: { scope: "QUESTION", questionId: { in: ids } } })
    ).count;
    res.questions = (await tx.question.deleteMany({ where: { id: { in: ids } } })).count;
    res.platformImportItems = (await tx.platformImportItem.deleteMany({})).count;
    res.platformImportJobs = (await tx.platformImportJob.deleteMany({})).count;
    res.importBatches = (await tx.importBatch.deleteMany({})).count;
    res.mcqImportJobs = (await tx.mcqImportJob.deleteMany({})).count;
    return res;
  });

  const after = await getCounts();
  console.log("\n=== EXECUTED DELETIONS ===");
  console.log(JSON.stringify(deleted, null, 2));
  console.log("\n=== POST-CLEANUP COUNTS ===");
  console.log(JSON.stringify({ ...after, questionIdsToDelete: undefined }, null, 2));

  await prisma.$disconnect();
}

main().catch(async (err) => {
  console.error("QUESTION CLEANUP FAILED:", err);
  await prisma.$disconnect();
  process.exit(1);
});
