import { NextRequest, NextResponse } from "next/server";
import { prisma, Role } from "@exam/db";
import { requireRole } from "@/lib/auth";

export async function GET(req: NextRequest) {
  const auth = await requireRole([Role.TEACHER, Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const sp = req.nextUrl.searchParams;
  const q = sp.get("q")?.trim() || "";
  const dept = sp.get("dept")?.trim() || "";
  const yearParam = sp.get("year")?.trim() || "";
  const year = yearParam ? Number(yearParam) : undefined;
  const section = sp.get("section")?.trim() || "";

  const students = await prisma.student.findMany({
    where: {
      ...(dept ? { department: { equals: dept, mode: "insensitive" } } : {}),
      ...(year && Number.isInteger(year) ? { yearOfStudy: year } : {}),
      ...(section ? { section: { equals: section, mode: "insensitive" } } : {}),
      user: {
        deletedAt: null,
        isActive: true,
        role: Role.STUDENT,
      },
      ...(q
        ? {
            OR: [
              { rollNumber: { contains: q, mode: "insensitive" } },
              { department: { contains: q, mode: "insensitive" } },
              { section: { contains: q, mode: "insensitive" } },
              { batch: { contains: q, mode: "insensitive" } },
              { user: { fullName: { contains: q, mode: "insensitive" } } },
              { user: { email: { contains: q, mode: "insensitive" } } },
            ],
          }
        : {}),
    },
    include: {
      user: { select: { id: true, fullName: true, email: true } },
    },
    orderBy: [{ user: { fullName: "asc" } }, { rollNumber: "asc" }],
  });

  const formatted = students
    .map((s) => ({
      id: s.id,
      userId: s.userId,
      fullName: s.user.fullName,
      email: s.user.email,
      rollNumber: s.rollNumber || "",
      department: s.department,
      yearOfStudy: s.yearOfStudy,
      section: s.section || "",
      batch: s.batch || "",
    }))
    .sort((a, b) => {
      const byName = a.fullName.localeCompare(b.fullName, undefined, { sensitivity: "base" });
      if (byName !== 0) return byName;
      return a.rollNumber.localeCompare(b.rollNumber, undefined, { sensitivity: "base" });
    });

  return NextResponse.json({ students: formatted, total: formatted.length });
}
