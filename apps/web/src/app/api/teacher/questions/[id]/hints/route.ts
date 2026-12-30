import { NextRequest, NextResponse } from "next/server";
import { prisma, Role } from "@exam/db";
import { requireRole } from "@/lib/auth";
import { generateHintConfigForQuestion } from "@/lib/coding-engine/hint-generator";
import { generateAlgorithmAnimation } from "@/lib/coding-engine/animation-engine";
import type { QuestionParameter } from "@/lib/coding-engine/types";
import { z } from "zod";

const saveSchema = z.object({
  action: z.literal("SAVE_AND_APPROVE"),
  hintConfig: z.object({
    staffApproved: z.boolean().default(true),
    level1: z.object({
      enabled: z.boolean().default(true),
      simpleExplanation: z.string().min(1),
      inputMeaning: z.string().min(1),
      outputMeaning: z.string().min(1),
      constraintsSummary: z.string().default(""),
    }),
    level2: z.object({
      enabled: z.boolean().default(true),
      visualSummary: z.string().default(""),
      animationConfig: z.object({
        algorithm: z.string().min(1),
        sampleInput: z.string().optional(),
        title: z.string().optional(),
        isSolutionRevealing: z.boolean().default(false),
        staffApproved: z.boolean().default(true),
      }),
    }),
    level3: z.object({
      enabled: z.boolean().default(false),
      approachGuidance: z.string().default(""),
      suggestedDataStructures: z.array(z.string()).default([]),
      complexityHint: z.string().optional(),
    }),
  }),
});

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRole([Role.TEACHER, Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { id: questionId } = await params;
  const q = await prisma.question.findUnique({
    where: { id: questionId },
    include: {
      testCases: { where: { isHidden: false }, orderBy: { position: "asc" }, take: 2 },
    },
  });
  if (!q) return NextResponse.json({ error: "Question not found" }, { status: 404 });

  const hasSaved = q.hintConfig && typeof q.hintConfig === "object" && Object.keys(q.hintConfig).length > 0;
  const preview = generateHintConfigForQuestion({
    title: q.title,
    statement: q.statement,
    constraints: q.constraints,
    questionCategory: q.questionCategory,
    dataStructures: q.dataStructures,
    parameters: Array.isArray(q.parametersJson) ? (q.parametersJson as unknown as QuestionParameter[]) : [],
    returnType: q.returnType,
    sampleInput: q.testCases[0]?.input,
    sampleOutput: q.testCases[0]?.expectedOutput,
  });

  return NextResponse.json({
    questionId: q.id,
    hintConfig: hasSaved ? q.hintConfig : preview.config,
    isGeneratedDraft: !hasSaved,
    animationValid: preview.animationValid,
    stepCount: preview.stepCount,
  });
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRole([Role.TEACHER, Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { id: questionId } = await params;
  const body = await req.json().catch(() => null);

  const q = await prisma.question.findUnique({
    where: { id: questionId },
    include: {
      testCases: { where: { isHidden: false }, orderBy: { position: "asc" }, take: 2 },
    },
  });
  if (!q) return NextResponse.json({ error: "Question not found" }, { status: 404 });

  if (body?.action === "AUTO_GENERATE") {
    const generated = generateHintConfigForQuestion({
      title: q.title,
      statement: q.statement,
      constraints: q.constraints,
      questionCategory: q.questionCategory,
      dataStructures: q.dataStructures,
      parameters: Array.isArray(q.parametersJson) ? (q.parametersJson as unknown as QuestionParameter[]) : [],
      returnType: q.returnType,
      sampleInput: q.testCases[0]?.input,
      sampleOutput: q.testCases[0]?.expectedOutput,
    });
    await prisma.question.update({
      where: { id: questionId },
      data: { hintConfig: generated.config as never },
    });
    return NextResponse.json({
      ok: true,
      hintConfig: generated.config,
      animationValid: generated.animationValid,
      stepCount: generated.stepCount,
    });
  }

  const parsed = saveSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  const cfg = parsed.data.hintConfig;
  let stepCount = 0;
  if (cfg.level2.enabled && cfg.level2.animationConfig.algorithm !== "none") {
    const anim = generateAlgorithmAnimation(
      cfg.level2.animationConfig as never,
      q.testCases[0]?.input
    );
    stepCount = anim?.steps.length ?? 0;
    if (stepCount === 0) {
      return NextResponse.json(
        { error: "Level 2 animation produced 0 valid steps against the sample input. Adjust sample input or algorithm type." },
        { status: 400 }
      );
    }
  }

  const approvedConfig = { ...cfg, staffApproved: true };
  await prisma.question.update({
    where: { id: questionId },
    data: {
      hintConfig: approvedConfig as never,
      animationConfig: cfg.level2.animationConfig as never,
    },
  });

  return NextResponse.json({ ok: true, hintConfig: approvedConfig, stepCount });
}
