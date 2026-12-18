import { NextRequest, NextResponse } from "next/server";
import { Role } from "@exam/db";
import { LANGUAGES } from "@exam/shared";
import { requireRole } from "@/lib/auth";
import { getExecutionQueue, getRedis } from "@/lib/queue";
import { QueueEvents } from "bullmq";
import { z } from "zod";

const valSchema = z.object({
  itemId: z.string().optional(),
  language: z.enum(LANGUAGES),
  referenceCode: z.string().min(5).max(50000),
  sampleCases: z.array(z.object({ input: z.string(), expectedOutput: z.string() })).default([]),
  candidateInputs: z.array(z.string()).min(5).max(30),
});

export async function POST(req: NextRequest) {
  const auth = await requireRole([Role.TEACHER, Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const body = await req.json().catch(() => null);
  const parsed = valSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid reference validation request", details: parsed.error.flatten() }, { status: 400 });
  }

  const queue = getExecutionQueue();
  const job = await queue.add("validate-reference", {
    type: "VALIDATE_REFERENCE",
    attemptId: "ref-val",
    examId: "ref-val",
    questionId: "ref-val",
    language: parsed.data.language,
    code: parsed.data.referenceCode,
    sampleCases: parsed.data.sampleCases,
    candidateInputs: parsed.data.candidateInputs,
    importItemId: parsed.data.itemId,
  });

  const qe = new QueueEvents("code-execution", { connection: getRedis().duplicate() as never });
  try {
    const result = await job.waitUntilFinished(qe, 20000);
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      {
        verified: false,
        validationStatus: "Needs Manual Validation",
        error: err instanceof Error ? err.message : "Reference validation timed out",
      },
      { status: 500 }
    );
  } finally {
    await qe.close().catch(() => {});
  }
}
