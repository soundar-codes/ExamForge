import { NextRequest, NextResponse } from "next/server";
import { Role } from "@exam/db";
import { requireRole } from "@/lib/auth";
import { generateProblemHiddenTests } from "@/lib/testcase-generator";
import { z } from "zod";

const genSchema = z.object({
  title: z.string().min(1).max(500),
  seed: z.number().int().optional(),
});

export async function POST(req: NextRequest) {
  const auth = await requireRole([Role.TEACHER, Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const body = await req.json().catch(() => null);
  const parsed = genSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }

  const seed = parsed.data.seed ?? Date.now();
  const res = generateProblemHiddenTests(parsed.data.title, seed);
  return NextResponse.json(res);
}
