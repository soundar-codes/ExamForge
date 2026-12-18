import { NextRequest, NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { prisma, Role } from "@exam/db";
import { requireRole } from "@/lib/auth";
import { syncStudentTargetedExams } from "@/lib/exam-eligibility";
import { z } from "zod";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const rowSchema = z.object({
  rowNumber: z.number().int().positive(),
  fullName: z.string(),
  email: z.string(),
  rollNumber: z.string().optional().default(""),
  department: z.string().optional().default("CSE"),
  yearOfStudy: z.number().int().min(1).max(8).optional().default(1),
  section: z.string().optional().default(""),
  batch: z.string().optional().default(""),
  phone: z.string().optional().default(""),
});

const commitSchema = z.object({
  filename: z.string().min(1).max(255),
  fileType: z.string().min(1).max(20),
  mode: z.enum(["CREATE_ONLY", "SKIP_EXISTING", "UPDATE_EXISTING"]).default("SKIP_EXISTING"),
  confirmInvalidSkip: z.boolean().default(false),
  confirmUpdateExisting: z.boolean().default(false),
  rows: z.array(rowSchema).min(1).max(5000),
});

function normalizeFirstName(fullName: string): string {
  const first = fullName.trim().split(/\s+/)[0] || "student";
  const cleaned = first.toLowerCase().replace(/[^a-z0-9]/g, "");
  return cleaned || "student";
}

export async function POST(req: NextRequest) {
  const auth = await requireRole([Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const body = await req.json().catch(() => null);
  const parsed = commitSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid import commit payload", details: parsed.error.flatten() }, { status: 400 });
  }

  const { filename, fileType, mode, confirmInvalidSkip, confirmUpdateExisting, rows } = parsed.data;
  if (mode === "UPDATE_EXISTING" && !confirmUpdateExisting) {
    return NextResponse.json(
      { error: "Explicit admin confirmation is required before updating existing student records." },
      { status: 400 }
    );
  }

  // Server-side re-validation
  const seenEmails = new Set<string>();
  const seenRolls = new Set<string>();
  const invalidDetails: { rowNumber: number; email: string; reason: string }[] = [];

  for (const r of rows) {
    const email = r.email.trim().toLowerCase();
    const name = r.fullName.trim();
    const roll = r.rollNumber.trim();
    if (!name || !EMAIL_RE.test(email)) {
      invalidDetails.push({ rowNumber: r.rowNumber, email, reason: !name ? "Missing name" : "Invalid email" });
      continue;
    }
    if (seenEmails.has(email)) {
      invalidDetails.push({ rowNumber: r.rowNumber, email, reason: "Duplicate email in file" });
      continue;
    }
    if (roll && seenRolls.has(roll)) {
      invalidDetails.push({ rowNumber: r.rowNumber, email, reason: `Duplicate register number ${roll}` });
      continue;
    }
    seenEmails.add(email);
    if (roll) seenRolls.add(roll);
  }

  if (invalidDetails.length > 0 && !confirmInvalidSkip) {
    return NextResponse.json(
      { error: "File contains invalid or duplicate rows. Confirm skipping invalid rows to proceed.", invalidDetails },
      { status: 400 }
    );
  }

  let created = 0;
  let updated = 0;
  let skipped = invalidDetails.length;
  let failed = 0;
  const defaultPasswordHash = await bcrypt.hash("123456", 12);
  const validSeenEmails = new Set<string>();
  const validSeenRolls = new Set<string>();

  for (const r of rows) {
    const email = r.email.trim().toLowerCase();
    const fullName = r.fullName.trim();
    const rollNumber = r.rollNumber.trim() || null;
    const department = r.department.trim() || "CSE";
    const yearOfStudy = r.yearOfStudy || 1;
    const section = r.section.trim() || null;
    const batch = r.batch.trim() || null;
    const phone = r.phone.trim() || null;

    if (!fullName || !EMAIL_RE.test(email)) continue;
    if (validSeenEmails.has(email)) continue;
    if (rollNumber && validSeenRolls.has(rollNumber)) continue;
    validSeenEmails.add(email);
    if (rollNumber) validSeenRolls.add(rollNumber);

    const existingUser = await prisma.user.findUnique({
      where: { email },
      include: { student: true },
    });

    if (existingUser) {
      if (mode === "UPDATE_EXISTING" && confirmUpdateExisting) {
        try {
          await prisma.$transaction(async (tx) => {
            await tx.user.update({
              where: { id: existingUser.id },
              data: { fullName },
            });
            if (existingUser.student) {
              await tx.student.update({
                where: { id: existingUser.student.id },
                data: {
                  department,
                  yearOfStudy,
                  ...(rollNumber ? { rollNumber } : {}),
                  ...(section !== null ? { section } : {}),
                  ...(batch !== null ? { batch } : {}),
                  ...(phone !== null ? { phone } : {}),
                },
              });
            }
          });
          updated++;
          if (existingUser.student?.id) {
            await syncStudentTargetedExams(existingUser.student.id).catch(() => 0);
          }
        } catch {
          failed++;
        }
      } else {
        skipped++;
      }
      continue;
    }

    if (rollNumber) {
      const rollTaken = await prisma.student.findUnique({ where: { rollNumber } });
      if (rollTaken) {
        failed++;
        continue;
      }
    }

    try {
      const createdUser = await prisma.user.create({
        data: {
          email,
          fullName,
          passwordHash: defaultPasswordHash,
          role: Role.STUDENT,
          mustChangePassword: true,
          student: {
            create: {
              department,
              yearOfStudy,
              rollNumber,
              section,
              batch,
              phone,
            },
          },
        },
        select: { student: { select: { id: true } } },
      });
      if (createdUser.student?.id) {
        await syncStudentTargetedExams(createdUser.student.id).catch(() => 0);
      }
      created++;
    } catch {
      failed++;
    }
  }

  const importLog = await prisma.studentImportLog.create({
    data: {
      adminId: auth.user!.sub,
      adminEmail: auth.user!.email,
      filename,
      fileType,
      mode,
      totalRows: rows.length,
      createdCount: created,
      updatedCount: updated,
      skippedCount: skipped,
      failedCount: failed,
    },
  });

  await prisma.auditLog.create({
    data: {
      actorId: auth.user!.sub,
      action: "ADMIN_BULK_STUDENT_IMPORT",
      entityType: "StudentImportLog",
      entityId: importLog.id,
      metadata: { filename, fileType, mode, totalRows: rows.length, created, updated, skipped, failed },
    },
  });

  return NextResponse.json({
    ok: true,
    summary: {
      total: rows.length,
      created,
      updated,
      skipped,
      failed,
    },
    importLog,
  });
}
