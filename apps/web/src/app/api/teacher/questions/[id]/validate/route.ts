import { NextRequest, NextResponse } from "next/server";
import { prisma, Role } from "@exam/db";
import { LANGUAGES, SupportedLanguage } from "@exam/shared";
import { requireRole } from "@/lib/auth";
import { getExecutionQueue, getRedis } from "@/lib/queue";
import { z } from "zod";

const validateSchema = z.object({
  language: z.enum(LANGUAGES).optional(),
  code: z.string().min(1).optional(),
});

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRole([Role.TEACHER, Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { id: questionId } = await params;
  const q = await prisma.question.findUnique({ where: { id: questionId } });
  if (!q || q.deletedAt) return NextResponse.json({ error: "Question not found" }, { status: 404 });

  if (auth.user!.role === Role.TEACHER && !q.isPublic && q.createdByTeacherId !== auth.user!.teacherId) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = await req.json().catch(() => ({}));
  const parsed = validateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  const language = (parsed.data.language || q.referenceLanguage || "python") as SupportedLanguage;
  const code = parsed.data.code || q.referenceSolution;
  if (!code) {
    return NextResponse.json({ error: "No reference solution provided" }, { status: 400 });
  }

  const queue = getExecutionQueue();
  const [workers, driverRaw] = await Promise.all([
    Promise.race([
      queue.getWorkers(),
      new Promise<never>((_, rej) => setTimeout(() => rej(new Error("Queue timeout")), 3000)),
    ]).catch(() => []),
    getRedis().get("worker:driver:status").catch(() => null),
  ]);
  let driverInfo: {
    driver?: string;
    status?: Record<string, boolean>;
    updatedAt?: number;
  } | null = null;
  if (driverRaw) {
    try {
      driverInfo = JSON.parse(driverRaw) as {
        driver?: string;
        status?: Record<string, boolean>;
        updatedAt?: number;
      };
    } catch {
      driverInfo = null;
    }
  }

  const workerCount = Array.isArray(workers) ? workers.length : 0;
  const heartbeatFresh =
    typeof driverInfo?.updatedAt === "number" && Date.now() - driverInfo.updatedAt < 180_000;
  const workerOnline = workerCount > 0 || heartbeatFresh;

  if (!workerOnline) {
    return NextResponse.json(
      { error: "Code execution service is currently unavailable (no active worker). Please try again shortly." },
      { status: 503 }
    );
  }
  if (driverInfo?.status && driverInfo.status[language] === false) {
    return NextResponse.json(
      {
        error: `Execution driver (${driverInfo.driver || "local"}) is not ready for ${language}. Check worker sandbox/compiler setup.`,
      },
      { status: 503 }
    );
  }

  const job = await queue.add("validate", {
    type: "VALIDATE",
    userId: auth.user!.sub,
    attemptId: `validate-${questionId}`,
    examId: "",
    questionId,
    language,
    code,
  });

  return NextResponse.json({ jobId: job.id });
}
