import { NextRequest, NextResponse } from "next/server";
import { prisma, Role } from "@exam/db";
import { requireRole } from "@/lib/auth";
import { z } from "zod";

const CATEGORIES = [
  "normal",
  "min_boundary",
  "max_boundary",
  "edge_case",
  "special_case",
  "performance",
] as const;

const saveSchema = z.object({
  action: z.literal("SAVE_AND_APPROVE"),
  cases: z
    .array(
      z.object({
        id: z.string().optional(),
        category: z.enum(CATEGORIES),
        input: z.string().min(1),
        expectedOutput: z.string().min(1),
        weight: z.number().positive().default(1),
        explanation: z.string().optional(),
        staffApproved: z.boolean().default(true),
      })
    )
    .min(5, "Minimum 5 hidden test cases required (6 recommended)")
    .max(12),
});

const draftTemplateSchema = z.object({
  action: z.literal("GENERATE_DRAFT_TEMPLATE"),
});

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRole([Role.TEACHER, Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { id: questionId } = await params;
  const question = await prisma.question.findUnique({
    where: { id: questionId },
    select: {
      id: true,
      title: true,
      statement: true,
      ioFormat: true,
      constraints: true,
      referenceSolution: true,
      referenceLanguage: true,
      testCases: {
        where: { isHidden: true },
        orderBy: { position: "asc" },
      },
    },
  });

  if (!question) return NextResponse.json({ error: "Question not found" }, { status: 404 });

  const hidden = question.testCases;
  const approvedCount = hidden.filter((t) => t.staffApproved).length;
  const categoriesPresent = Array.from(new Set(hidden.map((t) => t.category)));

  return NextResponse.json({
    question: {
      id: question.id,
      title: question.title,
      hasReferenceSolution: Boolean(question.referenceSolution?.trim()),
      referenceLanguage: question.referenceLanguage,
      constraints: question.constraints,
    },
    hiddenTestCases: hidden,
    summary: {
      totalHidden: hidden.length,
      approvedCount,
      meetsMinimumFive: hidden.length >= 5,
      allApproved: hidden.length >= 5 && approvedCount === hidden.length,
      categoriesPresent,
    },
  });
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRole([Role.TEACHER, Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { id: questionId } = await params;
  const body = await req.json().catch(() => null);

  const draftParsed = draftTemplateSchema.safeParse(body);
  if (draftParsed.success) {
    const question = await prisma.question.findUnique({
      where: { id: questionId },
      select: {
        id: true,
        title: true,
        constraints: true,
        testCases: { where: { isHidden: false }, orderBy: { position: "asc" }, take: 2 },
      },
    });
    if (!question) return NextResponse.json({ error: "Question not found" }, { status: 404 });

    const sampleInput = question.testCases[0]?.input || "";
    const drafts = CATEGORIES.map((category, idx) => ({
      category,
      input: idx === 0 && sampleInput ? sampleInput : "",
      expectedOutput: "",
      weight: category === "performance" || category === "max_boundary" ? 2 : 1,
      explanation: `Hidden ${category.replace("_", " ")} case — verify input and derive expected output from reference solution before approval.`,
      staffApproved: false,
    }));

    return NextResponse.json({
      ok: true,
      note: "Expected outputs are never fabricated. Run your reference solution or enter verified outputs before clicking Save & Approve.",
      drafts,
    });
  }

  const parsed = saveSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  const question = await prisma.question.findUnique({ where: { id: questionId }, select: { id: true } });
  if (!question) return NextResponse.json({ error: "Question not found" }, { status: 404 });

  const updated = await prisma.$transaction(async (tx) => {
    await tx.testCase.deleteMany({ where: { questionId, isHidden: true } });
    const created = [];
    for (let i = 0; i < parsed.data.cases.length; i++) {
      const c = parsed.data.cases[i];
      const row = await tx.testCase.create({
        data: {
          questionId,
          input: c.input,
          expectedOutput: c.expectedOutput,
          isSample: false,
          isHidden: true,
          source: "staff_verified",
          groupName: c.category,
          category: c.category,
          staffApproved: c.staffApproved,
          weight: c.weight,
          explanation: c.explanation || `${c.category} hidden test case`,
          position: 100 + i,
        },
      });
      created.push(row);
    }
    return created;
  });

  return NextResponse.json({
    ok: true,
    savedCount: updated.length,
    approvedCount: updated.filter((t) => t.staffApproved).length,
    hiddenTestCases: updated,
  });
}
