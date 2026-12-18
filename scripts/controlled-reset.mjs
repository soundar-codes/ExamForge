import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
import { createRequire } from "node:module";
import { prisma, Role } from "../packages/db/dist/index.js";

const require = createRequire(new URL("../apps/web/package.json", import.meta.url));
const bcrypt = require("bcryptjs");

function parseEnvUrl(urlStr) {
  try {
    const u = new URL(urlStr);
    return {
      protocol: u.protocol.replace(":", ""),
      host: u.hostname,
      port: u.port || "5432",
      database: u.pathname.replace(/^\//, ""),
    };
  } catch {
    return null;
  }
}

async function getCounts() {
  const [
    users,
    students,
    teachers,
    questions,
    exams,
    attempts,
    answers,
    submissions,
    proctorEvents,
    auditLogs,
    notifications,
    studentImportLogs,
    mcqImportJobs,
    platformImportJobs,
    rulesAcceptances,
    globalTemplates,
  ] = await Promise.all([
    prisma.user.count(),
    prisma.student.count(),
    prisma.teacher.count(),
    prisma.question.count(),
    prisma.exam.count(),
    prisma.attempt.count(),
    prisma.answer.count(),
    prisma.codeSubmission.count(),
    prisma.proctorEvent.count(),
    prisma.auditLog.count(),
    prisma.notification.count(),
    prisma.studentImportLog.count(),
    prisma.mcqImportJob.count(),
    prisma.platformImportJob.count(),
    prisma.rulesAcceptance.count(),
    prisma.codeTemplate.count({ where: { scope: "GLOBAL" } }),
  ]);
  return {
    users,
    students,
    teachers,
    questions,
    exams,
    attempts,
    answers,
    submissions,
    proctorEvents,
    auditLogs,
    notifications,
    studentImportLogs,
    mcqImportJobs,
    platformImportJobs,
    rulesAcceptances,
    globalTemplates,
  };
}

async function main() {
  const dbUrl = process.env.DATABASE_URL || "";
  const info = parseEnvUrl(dbUrl);
  if (!info || !info.database.includes("exam_platform")) {
    throw new Error(`Refusing reset: active DATABASE_URL target is not verified as exam_platform (${JSON.stringify(info)})`);
  }

  const isProd = process.env.NODE_ENV === "production";
  if (isProd && process.env.ALLOW_PROD_RESET !== "I_AUTHORIZE_PROD_RESET") {
    throw new Error("Refusing destructive reset in production without ALLOW_PROD_RESET=I_AUTHORIZE_PROD_RESET.");
  }

  console.log("=== TARGET DATABASE VERIFICATION ===");
  console.log(`Provider: ${info.protocol} | Host: ${info.host}:${info.port} | Database: ${info.database} | Env: ${process.env.NODE_ENV || "development"}`);

  const before = await getCounts();
  console.log("\n=== DELETION PREVIEW (CURRENT RECORD COUNTS) ===");
  console.table(before);

  const confirmed = process.argv.includes("--confirm=RESET_EXAM_PLATFORM");
  if (!confirmed) {
    console.log("\nDry-run preview only. To create a backup, reset application data, and seed initial accounts, run:");
    console.log("  node scripts/controlled-reset.mjs --confirm=RESET_EXAM_PLATFORM");
    await prisma.$disconnect();
    return;
  }

  // Create PostgreSQL backup before deletion
  const backupsDir = path.resolve("backups");
  fs.mkdirSync(backupsDir, { recursive: true });
  const backupFile = path.join(backupsDir, `exam_platform_backup_${Date.now()}.sql`);
  const pgDumpUrl = dbUrl.split("?")[0];
  try {
    execSync(`pg_dump "${pgDumpUrl}" --no-owner --no-acl -f "${backupFile}"`, { stdio: "pipe" });
    console.log(`\nBackup created: ${backupFile} (${fs.statSync(backupFile).size} bytes)`);
  } catch (err) {
    throw new Error(`Backup failed before reset; aborting deletion: ${err instanceof Error ? err.message : String(err)}`);
  }

  // Controlled transactional cleanup (preserving schema, _prisma_migrations, and GLOBAL CodeTemplates)
  await prisma.$transaction(async (tx) => {
    await tx.submissionCaseResult.deleteMany();
    await tx.codeSubmission.deleteMany();
    await tx.proctorEvent.deleteMany();
    await tx.proctorSnapshot.deleteMany();
    await tx.systemCheckResult.deleteMany();
    await tx.plagiarismMatch.deleteMany();
    await tx.answer.deleteMany();
    await tx.attempt.deleteMany();
    await tx.reportExport.deleteMany();
    await tx.notification.deleteMany();
    await tx.examReassignment.deleteMany();
    await tx.examStudent.deleteMany();
    await tx.examQuestion.deleteMany();
    await tx.section.deleteMany();
    await tx.codeTemplate.deleteMany({ where: { scope: { not: "GLOBAL" } } });
    await tx.exam.deleteMany();
    await tx.testCase.deleteMany();
    await tx.mcqOption.deleteMany();
    await tx.question.deleteMany();
    await tx.platformImportItem.deleteMany();
    await tx.platformImportJob.deleteMany();
    await tx.mcqImportJob.deleteMany();
    await tx.importBatch.deleteMany();
    await tx.studentImportLog.deleteMany();
    await tx.rulesAcceptance.deleteMany();
    await tx.auditLog.deleteMany();
    await tx.passwordResetToken.deleteMany();
    await tx.student.deleteMany();
    await tx.teacher.deleteMany();
    await tx.user.deleteMany();
  });

  // Seed ONLY initial Admin and Teacher accounts
  const adminHash = await bcrypt.hash("admin", 12);
  await prisma.user.create({
    data: {
      email: "admin@kitcbe.com",
      fullName: "KITCBE Administrator",
      passwordHash: adminHash,
      role: Role.ADMIN,
      isActive: true,
      mustChangePassword: true,
    },
  });

  const teacherHash = await bcrypt.hash("teacher", 12);
  await prisma.user.create({
    data: {
      email: "teacher@kitcbe.com",
      fullName: "KITCBE Teacher",
      passwordHash: teacherHash,
      role: Role.TEACHER,
      isActive: true,
      mustChangePassword: true,
      teacher: { create: { department: "CSE" } },
    },
  });

  const after = await getCounts();
  console.log("\n=== POST-CLEANUP RECORD COUNTS ===");
  console.table(after);
  await prisma.$disconnect();
}

main().catch(async (e) => {
  console.error(e);
  await prisma.$disconnect();
  process.exit(1);
});
