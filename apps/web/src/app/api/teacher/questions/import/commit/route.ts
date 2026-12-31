import { NextRequest, NextResponse } from "next/server";
import { prisma, Role } from "@exam/db";
import { normalizeTestCaseText, buildContentBlocksFromQuestion } from "@exam/shared";
import { requireRole } from "@/lib/auth";
import { detectFunctionSchemaSuggestion } from "@/lib/coding-engine/schema-detector";
import { formatStudentIoFormat, sanitizeStudentContentBlocks } from "@/lib/coding-engine/io-formatter";
import type { ParsedQuestion } from "@/lib/question-parser";

export async function POST(req: NextRequest) {
  const auth = await requireRole([Role.TEACHER, Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const body = await req.json().catch(() => null);
  const batchId = typeof body?.batchId === "string" ? body.batchId : "";
  const questions: ParsedQuestion[] = Array.isArray(body?.questions) ? body.questions : [];

  if (!batchId || questions.length === 0) {
    return NextResponse.json({ error: "batchId and questions required" }, { status: 400 });
  }

  const batch = await prisma.importBatch.findUnique({ where: { id: batchId } });
  if (!batch) return NextResponse.json({ error: "Import batch not found" }, { status: 404 });
  if (auth.user!.role === Role.TEACHER && batch.teacherId !== auth.user!.teacherId) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  if (batch.status === "COMMITTED") {
    return NextResponse.json(
      {
        error: "Import batch already committed (duplicate import prevented).",
        found: batch.totalFound,
        created: batch.createdCount,
        failed: batch.failedCount,
      },
      { status: 409 }
    );
  }

  const approved = questions.filter((q) => q.approved !== false);
  const createdIds: string[] = [];
  const errors: { index: number; title: string; error: string }[] = [];

  for (let i = 0; i < approved.length; i++) {
    const q = approved[i];
    try {
      if (!q.title || q.title.trim().length < 3) throw new Error("Title too short");
      if (!q.statement || q.statement.trim().length < 5) throw new Error("Statement too short");

      if (q.type === "CODING") {
        const samples = (q.testCases || []).filter((t) => t.isSample).length;
        const hidden = (q.testCases || []).filter((t) => t.isHidden).length;
        if (samples < 1 || hidden < 1) {
          throw new Error(`Coding question requires at least 1 sample and 1 hidden test case (has ${samples} sample, ${hidden} hidden).`);
        }
      } else if (q.type === "SQL") {
        if (!q.testCases || q.testCases.length < 1) {
          throw new Error("SQL question requires at least 1 valid test case.");
        }
      } else if (q.type === "MCQ_SINGLE" || q.type === "MCQ_MULTI") {
        if (!q.mcqOptions || q.mcqOptions.length < 2) {
          throw new Error("MCQ requires at least 2 options.");
        }
      }

      const firstSample = (q.testCases || []).find((t) => t.isSample) || (q.testCases || [])[0];
      const detected =
        q.type === "CODING"
          ? detectFunctionSchemaSuggestion({
              title: q.title.trim(),
              statement: q.statement.trim(),
              sampleInput: firstSample?.input,
              sampleExpectedOutput: firstSample?.expectedOutput,
            })
          : null;
      const useFnMode = detected?.executionMode === "FUNCTION" && detected.parameters.length > 0;
      const comparisonMode =
        detected?.returnType === "ListNode"
          ? "LINKED_LIST"
          : detected?.returnType === "TreeNode"
          ? "BINARY_TREE"
          : detected?.returnType === "boolean"
          ? "EXACT_BOOL"
          : detected?.returnType === "string"
          ? "EXACT_STRING"
          : detected?.returnType === "double"
          ? "FLOAT_TOLERANCE"
          : detected?.returnType?.includes("[]")
          ? "ARRAY_EXACT"
          : "EXACT_INT";

      const created = await prisma.question.create({
        data: {
          type: q.type,
          title: q.title.trim(),
          statement: q.statement.trim(),
          contentBlocks: sanitizeStudentContentBlocks(
            q.contentBlocks && q.contentBlocks.length > 0
              ? q.contentBlocks
              : buildContentBlocksFromQuestion(q),
            useFnMode && detected
              ? { executionMode: "FUNCTION", parameters: detected.parameters, returnType: detected.returnType }
              : null
          ) as never,
          constraints: q.constraints,
          ioFormat: formatStudentIoFormat(
            q.ioFormat,
            useFnMode && detected
              ? { executionMode: "FUNCTION", parameters: detected.parameters, returnType: detected.returnType }
              : null
          ),
          difficulty: q.difficulty || "Medium",
          subject: q.subject || "General",
          topic: q.topic || "General",
          marks: Number(q.marks) || 10,
          allowedLanguages: q.type === "SQL" ? ["sql"] : q.allowedLanguages || ["python", "java", "c", "cpp", "javascript"],
          ...(useFnMode && detected
            ? {
                executionMode: "FUNCTION",
                schemaVersion: 2,
                harnessVersion: "2.0.0",
                functionName: detected.functionName,
                parametersJson: detected.parameters as never,
                returnType: detected.returnType,
                dataStructures: detected.dataStructures,
                comparisonMode,
              }
            : {}),
          sqlDialect: q.sqlDialect,
          sqlSchema: q.sqlSchema,
          sqlSeedData: q.sqlSeedData,
          sqlOrderSensitive: Boolean(q.sqlOrderSensitive),
          createdByTeacherId: batch.teacherId,
          ...(q.testCases?.length
            ? {
                testCases: {
                  create: q.testCases.map((tc, idx) => ({
                    input: normalizeTestCaseText(tc.input || ""),
                    expectedOutput: normalizeTestCaseText(tc.expectedOutput || ""),
                    isSample: Boolean(tc.isSample),
                    isHidden: tc.isHidden !== undefined ? Boolean(tc.isHidden) : !tc.isSample,
                    groupName: tc.groupName || (tc.isSample ? "sample" : "hidden"),
                    weight: Number(tc.weight) || 1,
                    position: idx,
                  })),
                },
              }
            : {}),
          ...(q.mcqOptions?.length
            ? {
                mcqOptions: {
                  create: q.mcqOptions.map((o, idx) => ({
                    label: o.label,
                    isCorrect: Boolean(o.isCorrect),
                    position: idx,
                  })),
                },
              }
            : {}),
        },
      });
      createdIds.push(created.id);
    } catch (err) {
      errors.push({
        index: i + 1,
        title: q.title || `Question ${i + 1}`,
        error: err instanceof Error ? err.message : "Failed to create question",
      });
    }
  }

  await prisma.importBatch.update({
    where: { id: batchId },
    data: {
      status: "COMMITTED",
      createdCount: createdIds.length,
      failedCount: errors.length,
    },
  });

  return NextResponse.json({
    batchId,
    found: batch.totalFound,
    approved: approved.length,
    created: createdIds.length,
    failed: errors.length,
    errors,
    createdIds,
  });
}
