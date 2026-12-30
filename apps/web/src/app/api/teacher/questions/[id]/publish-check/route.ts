import { NextRequest, NextResponse } from "next/server";
import { Role } from "@exam/db";
import { requireRole } from "@/lib/auth";
import { validateQuestionForPublication } from "@/lib/publication-validator";

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRole([Role.TEACHER, Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { id: questionId } = await params;
  const result = await validateQuestionForPublication(questionId);
  return NextResponse.json(result, { status: result.valid ? 200 : 422 });
}
