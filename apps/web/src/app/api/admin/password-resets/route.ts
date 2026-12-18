import { NextRequest, NextResponse } from "next/server";
import { prisma, Role } from "@exam/db";
import { requireRole } from "@/lib/auth";

export async function GET(req: NextRequest) {
  const auth = await requireRole([Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const sp = req.nextUrl.searchParams;
  const q = sp.get("q")?.trim() || "";
  const role = sp.get("role")?.trim() || "";
  const status = sp.get("status")?.trim() || "";
  const sort = sp.get("sort") === "asc" ? "asc" : "desc";

  const where: Record<string, unknown> = {};
  if (status && ["Pending", "Approved", "Rejected", "Completed"].includes(status)) {
    where.status = status;
  }
  if (q || (role && ["STUDENT", "TEACHER", "ADMIN"].includes(role))) {
    where.user = {
      ...(role && ["STUDENT", "TEACHER", "ADMIN"].includes(role) ? { role: role as Role } : {}),
      ...(q
        ? {
            OR: [
              { fullName: { contains: q, mode: "insensitive" } },
              { email: { contains: q, mode: "insensitive" } },
              { student: { rollNumber: { contains: q, mode: "insensitive" } } },
            ],
          }
        : {}),
    };
  }

  const [requests, pending, approved, completed, rejected] = await Promise.all([
    prisma.passwordResetRequest.findMany({
      where,
      orderBy: { createdAt: sort },
      take: 100,
      include: {
        user: {
          select: {
            id: true,
            email: true,
            fullName: true,
            role: true,
            student: { select: { rollNumber: true, department: true } },
            teacher: { select: { department: true } },
          },
        },
        processedBy: { select: { email: true, fullName: true } },
      },
    }),
    prisma.passwordResetRequest.count({ where: { status: "Pending" } }),
    prisma.passwordResetRequest.count({ where: { status: "Approved" } }),
    prisma.passwordResetRequest.count({ where: { status: "Completed" } }),
    prisma.passwordResetRequest.count({ where: { status: "Rejected" } }),
  ]);

  return NextResponse.json({
    requests,
    counts: { pending, approved, completed, rejected },
  });
}
