import { NextRequest, NextResponse } from "next/server";
import fs from "fs/promises";
import path from "path";
import { prisma, Role } from "@exam/db";
import { requireRole } from "@/lib/auth";
import { z } from "zod";

const snapshotSchema = z.object({
  imageDataUrl: z.string().max(500_000),
  faceCount: z.number().int().min(0).max(10).default(1),
});

export async function POST(req: NextRequest, { params }: { params: Promise<{ attemptId: string }> }) {
  const auth = await requireRole([Role.STUDENT]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { attemptId } = await params;
  const attempt = await prisma.attempt.findUnique({ where: { id: attemptId } });
  if (!attempt || attempt.studentId !== auth.user!.studentId) {
    return NextResponse.json({ error: "Attempt not found" }, { status: 404 });
  }

  const body = await req.json().catch(() => null);
  const parsed = snapshotSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  const dir = path.join(process.cwd(), "uploads", "snapshots", attemptId);
  await fs.mkdir(dir, { recursive: true });
  const fileName = `${Date.now()}.jpg`;
  const filePath = path.join(dir, fileName);

  const base64 = parsed.data.imageDataUrl.replace(/^data:image\/\w+;base64,/, "");
  await fs.writeFile(filePath, Buffer.from(base64, "base64"));

  const snap = await prisma.proctorSnapshot.create({
    data: {
      attemptId,
      imagePath: `/uploads/snapshots/${attemptId}/${fileName}`,
      faceCount: parsed.data.faceCount,
    },
  });

  return NextResponse.json({ snapshot: snap });
}
