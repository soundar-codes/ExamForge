import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { prisma } = require("../packages/db/dist/index.js");
const bcrypt = require("../apps/web/node_modules/bcryptjs");

const EXECUTE = process.argv.includes("--execute");

async function getSnapshotCounts() {
  return {
    preserved: {
      admins: await prisma.user.count({ where: { role: "ADMIN", deletedAt: null } }),
      teachers: await prisma.user.count({ where: { role: "TEACHER", deletedAt: null } }),
      students: await prisma.student.count({ where: { user: { deletedAt: null } } }),
      questions: await prisma.question.count({ where: { deletedAt: null } }),
      mcqOptions: await prisma.mcqOption.count(),
      testCases: await prisma.testCase.count(),
      codeTemplatesNonExam: await prisma.codeTemplate.count({ where: { scope: { not: "EXAM" } } }),
      studentImportLogs: await prisma.studentImportLog.count(),
    },
    toDelete: {
      submissionCaseResults: await prisma.submissionCaseResult.count(),
      codeSubmissions: await prisma.codeSubmission.count(),
      answers: await prisma.answer.count(),
      proctorEvents: await prisma.proctorEvent.count(),
      proctorSnapshots: await prisma.proctorSnapshot.count(),
      systemCheckResults: await prisma.systemCheckResult.count(),
      attempts: await prisma.attempt.count(),
      examReassignments: await prisma.examReassignment.count(),
      examStudents: await prisma.examStudent.count(),
      examQuestions: await prisma.examQuestion.count(),
      sections: await prisma.section.count(),
      codeTemplatesExam: await prisma.codeTemplate.count({ where: { scope: "EXAM" } }),
      plagiarismMatches: await prisma.plagiarismMatch.count(),
      reportExports: await prisma.reportExport.count(),
      notifications: await prisma.notification.count(),
      rulesAcceptances: await prisma.rulesAcceptance.count(),
      passwordResetRequests: await prisma.passwordResetRequest.count(),
      passwordResetTokens: await prisma.passwordResetToken.count(),
      auditLogs: await prisma.auditLog.count(),
      exams: await prisma.exam.count(),
    },
  };
}

async function main() {
  const before = await getSnapshotCounts();
  console.log("=== DRY-RUN / PRE-RESET COUNTS ===");
  console.log(JSON.stringify(before, null, 2));

  if (!EXECUTE) {
    console.log("\nDry-run complete. Pass --execute (only after verified pg_dump backup) to perform reset.");
    await prisma.$disconnect();
    return;
  }

  const defaultPasswordHash = await bcrypt.hash("123456", 12);

  const deleted = await prisma.$transaction(async (tx) => {
    const res = {};
    res.submissionCaseResults = (await tx.submissionCaseResult.deleteMany({})).count;
    res.codeSubmissions = (await tx.codeSubmission.deleteMany({})).count;
    res.answers = (await tx.answer.deleteMany({})).count;
    res.proctorEvents = (await tx.proctorEvent.deleteMany({})).count;
    res.proctorSnapshots = (await tx.proctorSnapshot.deleteMany({})).count;
    res.systemCheckResults = (await tx.systemCheckResult.deleteMany({})).count;
    res.attempts = (await tx.attempt.deleteMany({})).count;
    res.examReassignments = (await tx.examReassignment.deleteMany({})).count;
    res.examStudents = (await tx.examStudent.deleteMany({})).count;
    res.examQuestions = (await tx.examQuestion.deleteMany({})).count;
    res.sections = (await tx.section.deleteMany({})).count;
    res.codeTemplatesExam = (await tx.codeTemplate.deleteMany({ where: { scope: "EXAM" } })).count;
    res.plagiarismMatches = (await tx.plagiarismMatch.deleteMany({})).count;
    res.reportExports = (await tx.reportExport.deleteMany({})).count;
    res.notifications = (await tx.notification.deleteMany({})).count;
    res.rulesAcceptances = (await tx.rulesAcceptance.deleteMany({})).count;
    res.passwordResetRequests = (await tx.passwordResetRequest.deleteMany({})).count;
    res.passwordResetTokens = (await tx.passwordResetToken.deleteMany({})).count;
    res.auditLogs = (await tx.auditLog.deleteMany({})).count;
    res.exams = (await tx.exam.deleteMany({})).count;

    // Initialize preserved student accounts with temporary password "123456" & require password change
    const updatedStudents = await tx.user.updateMany({
      where: { role: "STUDENT", deletedAt: null },
      data: {
        passwordHash: defaultPasswordHash,
        mustChangePassword: true,
        activeSessionId: null,
      },
    });
    res.studentsPasswordInitialized = updatedStudents.count;
    return res;
  });

  const after = await getSnapshotCounts();
  console.log("\n=== EXECUTED DELETIONS & PASSWORD INIT ===");
  console.log(JSON.stringify(deleted, null, 2));
  console.log("\n=== POST-RESET VERIFICATION COUNTS ===");
  console.log(JSON.stringify(after, null, 2));

  await prisma.$disconnect();
}

main().catch(async (err) => {
  console.error("FRESH START RESET FAILED:", err);
  await prisma.$disconnect();
  process.exit(1);
});
