import { NextRequest, NextResponse } from "next/server";
import { prisma, Role } from "@exam/db";
import { requireRole } from "@/lib/auth";

const CURRENT_RULES_VERSION = "1.0";

export async function GET() {
  const auth = await requireRole([Role.STUDENT]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const studentId = auth.user!.studentId;
  if (!studentId) return NextResponse.json({ error: "Student profile required" }, { status: 400 });

  const record = await prisma.rulesAcceptance.findUnique({
    where: {
      studentId_rulesVersion: {
        studentId,
        rulesVersion: CURRENT_RULES_VERSION,
      },
    },
  });

  return NextResponse.json({
    rulesVersion: CURRENT_RULES_VERSION,
    accepted: Boolean(record),
    acceptedAt: record?.acceptedAt ?? null,
  });
}

export async function POST(req: NextRequest) {
  const auth = await requireRole([Role.STUDENT]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const studentId = auth.user!.studentId;
  if (!studentId) return NextResponse.json({ error: "Student profile required" }, { status: 400 });

  const body = await req.json().catch(() => null);
  if (!body?.accepted) {
    return NextResponse.json({ error: "You must accept the Rules & Regulations to continue." }, { status: 400 });
  }

  const ip = req.headers.get("x-forwarded-for") || "local";
  const record = await prisma.rulesAcceptance.upsert({
    where: {
      studentId_rulesVersion: {
        studentId,
        rulesVersion: CURRENT_RULES_VERSION,
      },
    },
    update: { acceptedAt: new Date(), ipAddress: ip },
    create: {
      studentId,
      rulesVersion: CURRENT_RULES_VERSION,
      ipAddress: ip,
    },
  });

  return NextResponse.json({
    ok: true,
    rulesVersion: record.rulesVersion,
    acceptedAt: record.acceptedAt,
  });
}
