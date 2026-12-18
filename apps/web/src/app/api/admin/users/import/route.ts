import { NextRequest, NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { prisma, Role } from "@exam/db";
import { requireRole } from "@/lib/auth";
import { z } from "zod";

const importSchema = z.object({
  csv: z.string().min(1),
});

function normalizeFirstName(fullName: string): string {
  const first = fullName.trim().split(/\s+/)[0] || "student";
  const cleaned = first.toLowerCase().replace(/[^a-z0-9]/g, "");
  return cleaned || "student";
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function POST(req: NextRequest) {
  const auth = await requireRole([Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const body = await req.json().catch(() => null);
  const parsed = importSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "CSV text required" }, { status: 400 });
  }

  const lines = parsed.data.csv
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  let startIdx = 0;
  if (lines[0]?.toLowerCase().includes("email")) startIdx = 1;

  const dataRows = lines.slice(startIdx);
  let created = 0;
  let existing = 0;
  let skipped = 0;
  const invalidEmails: string[] = [];
  const duplicates: string[] = [];
  const failed: string[] = [];
  const seenEmails = new Set<string>();
  const usedTempPasswords = new Set<string>();
  const initialCredentials: { fullName: string; email: string; tempPassword: string }[] = [];

  for (const line of dataRows) {
    const parts = line.split(",").map((p) => p.trim());
    // Support either fullName,email,... OR email,fullName,...
    let fullName = parts[0] || "";
    let email = (parts[1] || "").toLowerCase();
    if (EMAIL_RE.test(parts[0] || "") && !EMAIL_RE.test(parts[1] || "")) {
      email = parts[0].toLowerCase();
      fullName = parts[1] || email.split("@")[0];
    }
    const department = parts[2] || "CSE";
    const yearOfStudy = Number(parts[3]) || 1;
    const rollNumber = parts[4] || undefined;

    if (!EMAIL_RE.test(email)) {
      invalidEmails.push(line);
      skipped++;
      continue;
    }

    if (seenEmails.has(email)) {
      duplicates.push(email);
      skipped++;
      continue;
    }
    seenEmails.add(email);

    const found = await prisma.user.findUnique({ where: { email } });
    if (found) {
      // Idempotent: do NOT reset existing user's password or duplicate
      existing++;
      continue;
    }

    try {
      const passwordHash = await bcrypt.hash("123456", 12);
      await prisma.user.create({
        data: {
          email,
          fullName: fullName || email.split("@")[0],
          passwordHash,
          role: Role.STUDENT,
          mustChangePassword: true,
          student: {
            create: {
              department,
              yearOfStudy,
              rollNumber: rollNumber || null,
            },
          },
        },
      });
      created++;
    } catch {
      failed.push(email);
    }
  }

  await prisma.auditLog.create({
    data: {
      actorId: auth.user!.sub,
      action: "ADMIN_IMPORT_ROSTER",
      entityType: "User",
      metadata: {
        totalRows: dataRows.length,
        created,
        existing,
        skipped,
        invalidCount: invalidEmails.length,
        duplicateCount: duplicates.length,
        failedCount: failed.length,
      },
    },
  });

  return NextResponse.json({
    summary: {
      totalRows: dataRows.length,
      created,
      existing,
      skipped,
      invalidEmails,
      duplicates,
      failed,
    },
  });
}
