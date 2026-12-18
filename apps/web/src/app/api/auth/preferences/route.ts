import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@exam/db";
import { getSessionUser } from "@/lib/auth";
import { z } from "zod";

const prefSchema = z.object({
  preferredTheme: z.enum(["light", "dark", "system"]),
});

export async function GET() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const row = await prisma.user.findUnique({
    where: { id: user.sub },
    select: { preferredTheme: true },
  });
  return NextResponse.json({ preferredTheme: row?.preferredTheme ?? "system" });
}

export async function PATCH(req: NextRequest) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json().catch(() => null);
  const parsed = prefSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid theme preference" }, { status: 400 });
  }

  await prisma.user.update({
    where: { id: user.sub },
    data: { preferredTheme: parsed.data.preferredTheme },
  });

  return NextResponse.json({ ok: true, preferredTheme: parsed.data.preferredTheme });
}
