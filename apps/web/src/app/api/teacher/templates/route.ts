import { NextRequest, NextResponse } from "next/server";
import { prisma, Role } from "@exam/db";
import { createTemplateSchema } from "@exam/shared";
import { requireRole } from "@/lib/auth";

export async function GET(req: NextRequest) {
  const auth = await requireRole([Role.TEACHER, Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const scope = req.nextUrl.searchParams.get("scope");
  const templates = await prisma.codeTemplate.findMany({
    where: scope ? { scope: scope as never } : undefined,
    include: {
      exam: { select: { id: true, title: true } },
      question: { select: { id: true, title: true } },
    },
    orderBy: [{ scope: "asc" }, { language: "asc" }],
  });

  return NextResponse.json({ templates });
}

export async function POST(req: NextRequest) {
  const auth = await requireRole([Role.TEACHER, Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const body = await req.json().catch(() => null);
  const parsed = createTemplateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  const d = parsed.data;
  if (d.scope === "GLOBAL" && auth.user!.role !== Role.ADMIN) {
    return NextResponse.json({ error: "Only admins can modify global templates" }, { status: 403 });
  }

  const existing = await prisma.codeTemplate.findFirst({
    where: {
      scope: d.scope,
      language: d.language,
      examId: d.examId ?? null,
      questionId: d.questionId ?? null,
    },
  });

  const template = existing
    ? await prisma.codeTemplate.update({
        where: { id: existing.id },
        data: { headCode: d.headCode, bodyCode: d.bodyCode, tailCode: d.tailCode },
      })
    : await prisma.codeTemplate.create({
        data: {
          scope: d.scope,
          examId: d.examId ?? null,
          questionId: d.questionId ?? null,
          language: d.language,
          headCode: d.headCode,
          bodyCode: d.bodyCode,
          tailCode: d.tailCode,
        },
      });

  return NextResponse.json({ template });
}
