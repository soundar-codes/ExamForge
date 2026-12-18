import { NextRequest, NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { prisma, Role } from "@exam/db";
import { requireRole } from "@/lib/auth";
import { syncStudentTargetedExams } from "@/lib/exam-eligibility";
import { z } from "zod";

const createUserSchema = z.object({
  email: z.string().email(),
  fullName: z.string().min(2),
  password: z.string().min(6),
  role: z.enum(["ADMIN", "TEACHER", "STUDENT"]),
  department: z.string().default("CSE"),
  yearOfStudy: z.number().int().min(1).max(6).default(1),
  section: z.string().optional(),
  rollNumber: z.string().optional(),
});

export async function GET(req: NextRequest) {
  const auth = await requireRole([Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const roleFilter = req.nextUrl.searchParams.get("role") as Role | null;
  const search = req.nextUrl.searchParams.get("q")?.trim() || "";
  const dept = req.nextUrl.searchParams.get("dept")?.trim() || "";
  const yearParam = req.nextUrl.searchParams.get("year")?.trim() || "";
  const section = req.nextUrl.searchParams.get("section")?.trim() || "";
  const yearNum = yearParam ? Number(yearParam) : null;

  const users = await prisma.user.findMany({
    where: {
      deletedAt: null,
      ...(roleFilter ? { role: roleFilter } : {}),
      ...(dept || (yearNum && !Number.isNaN(yearNum)) || section
        ? {
            student: {
              ...(dept ? { department: { equals: dept, mode: "insensitive" } } : {}),
              ...(yearNum && !Number.isNaN(yearNum) ? { yearOfStudy: yearNum } : {}),
              ...(section ? { section: { equals: section, mode: "insensitive" } } : {}),
            },
          }
        : {}),
      ...(search
        ? {
            OR: [
              { fullName: { contains: search, mode: "insensitive" } },
              { email: { contains: search, mode: "insensitive" } },
              { student: { rollNumber: { contains: search, mode: "insensitive" } } },
              { student: { department: { contains: search, mode: "insensitive" } } },
              { student: { section: { contains: search, mode: "insensitive" } } },
              { student: { batch: { contains: search, mode: "insensitive" } } },
            ],
          }
        : {}),
    },
    select: {
      id: true,
      email: true,
      fullName: true,
      role: true,
      isActive: true,
      mustChangePassword: true,
      authProvider: true,
      activeSessionId: true,
      createdAt: true,
      student: { select: { id: true, rollNumber: true, department: true, yearOfStudy: true, section: true, batch: true } },
      teacher: { select: { id: true, department: true } },
    },
    orderBy: [{ fullName: "asc" }, { student: { rollNumber: "asc" } }],
  });

  users.sort((a, b) => {
    const byName = a.fullName.localeCompare(b.fullName, undefined, { sensitivity: "base" });
    if (byName !== 0) return byName;
    return (a.student?.rollNumber || "").localeCompare(b.student?.rollNumber || "", undefined, { sensitivity: "base" });
  });

  return NextResponse.json({
    users: users.map(({ activeSessionId, ...u }) => ({
      ...u,
      isLoggedIn: Boolean(activeSessionId),
    })),
  });
}

export async function POST(req: NextRequest) {
  const auth = await requireRole([Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const body = await req.json().catch(() => null);
  const parsed = createUserSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  const d = parsed.data;
  const normEmail = d.email.toLowerCase().trim();
  const existingEmail = await prisma.user.findUnique({ where: { email: normEmail }, select: { id: true } });
  if (existingEmail) {
    return NextResponse.json({ error: `User with email ${normEmail} already exists.` }, { status: 409 });
  }
  if (d.role === "STUDENT" && d.rollNumber?.trim()) {
    const existingRoll = await prisma.student.findUnique({
      where: { rollNumber: d.rollNumber.trim() },
      select: { id: true },
    });
    if (existingRoll) {
      return NextResponse.json({ error: `Register number ${d.rollNumber.trim()} already exists.` }, { status: 409 });
    }
  }
  const passwordHash = await bcrypt.hash(d.password, 12);

  const user = await prisma.user.create({
    data: {
      email: normEmail,
      fullName: d.fullName,
      passwordHash,
      role: d.role,
      ...(d.role === "STUDENT"
        ? {
            student: {
              create: {
                department: d.department,
                yearOfStudy: d.yearOfStudy,
                section: d.section || null,
                rollNumber: d.rollNumber || null,
              },
            },
          }
        : {}),
      ...(d.role === "TEACHER"
        ? {
            teacher: {
              create: { department: d.department },
            },
          }
        : {}),
    },
    select: { id: true, email: true, fullName: true, role: true, isActive: true, student: { select: { id: true } } },
  });

  if (user.student?.id) {
    await syncStudentTargetedExams(user.student.id).catch(() => 0);
  }

  await prisma.auditLog.create({
    data: {
      actorId: auth.user!.sub,
      action: "CREATE_USER",
      entityType: "User",
      entityId: user.id,
      metadata: { role: user.role },
    },
  });

  return NextResponse.json({ user }, { status: 201 });
}

export async function PATCH(req: NextRequest) {
  const auth = await requireRole([Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const body = await req.json().catch(() => null);
  if (!body?.id) {
    return NextResponse.json({ error: "id is required" }, { status: 400 });
  }

  const target = await prisma.user.findUnique({ where: { id: body.id } });
  if (!target || target.deletedAt) {
    return NextResponse.json({ error: "User not found" }, { status: 404 });
  }

  // Protect last active ADMIN from deactivation or demotion
  const demotingAdmin = target.role === "ADMIN" && body.role && body.role !== "ADMIN";
  const disablingAdmin = target.role === "ADMIN" && body.isActive === false;
  if (demotingAdmin || disablingAdmin) {
    const activeAdminCount = await prisma.user.count({
      where: { role: "ADMIN", isActive: true, deletedAt: null },
    });
    if (activeAdminCount <= 1) {
      return NextResponse.json(
        { error: "Cannot deactivate or demote the last active administrator" },
        { status: 409 }
      );
    }
  }

  const updateData: Record<string, unknown> = {};
  if (typeof body.isActive === "boolean") updateData.isActive = body.isActive;
  if (typeof body.fullName === "string" && body.fullName.trim().length >= 2) updateData.fullName = body.fullName.trim();
  if (body.role && ["ADMIN", "TEACHER", "STUDENT"].includes(body.role)) updateData.role = body.role;
  if (body.revokeSession) updateData.activeSessionId = null;

  if (typeof body.resetPassword === "string" && body.resetPassword.length >= 6) {
    updateData.passwordHash = await bcrypt.hash(body.resetPassword, 12);
    updateData.mustChangePassword = true;
    updateData.activeSessionId = null;
  }

  const user = await prisma.user.update({
    where: { id: body.id },
    data: updateData,
    select: { id: true, email: true, fullName: true, role: true, isActive: true, mustChangePassword: true },
  });

  await prisma.auditLog.create({
    data: {
      actorId: auth.user!.sub,
      action: body.resetPassword ? "ADMIN_RESET_PASSWORD" : body.revokeSession ? "ADMIN_REVOKE_SESSION" : "ADMIN_UPDATE_USER",
      entityType: "User",
      entityId: user.id,
      metadata: {
        roleChanged: body.role,
        isActiveChanged: body.isActive,
        sessionRevoked: Boolean(body.revokeSession),
      },
    },
  });

  return NextResponse.json({ user });
}
