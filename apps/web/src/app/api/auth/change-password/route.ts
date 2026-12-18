import { NextRequest, NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import crypto from "crypto";
import { prisma } from "@exam/db";
import { getSessionUser, signAccessToken, signRefreshToken, setAuthCookies } from "@/lib/auth";
import { z } from "zod";

const changeSchema = z.object({
  currentPassword: z.string().optional(),
  newPassword: z
    .string()
    .min(8, "Password must be at least 8 characters")
    .regex(/[A-Za-z]/, "Password must contain at least one letter")
    .regex(/[0-9!@#$%^&*]/, "Password must contain at least one number or symbol"),
  confirmPassword: z.string(),
});

export async function POST(req: NextRequest) {
  const session = await getSessionUser();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json().catch(() => null);
  const parsed = changeSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid input" }, { status: 400 });
  }

  const { currentPassword, newPassword, confirmPassword } = parsed.data;
  if (newPassword !== confirmPassword) {
    return NextResponse.json({ error: "New password and confirmation do not match" }, { status: 400 });
  }

  const user = await prisma.user.findUnique({ where: { id: session.sub } });
  if (!user || !user.isActive || user.deletedAt) {
    return NextResponse.json({ error: "Account not found" }, { status: 404 });
  }

  // Require currentPassword unless first-login forced change or Google-only user setting initial app password
  if (!user.mustChangePassword && user.authProvider === "local") {
    if (!currentPassword || !(await bcrypt.compare(currentPassword, user.passwordHash))) {
      return NextResponse.json({ error: "Current password is incorrect" }, { status: 400 });
    }
  }

  const passwordHash = await bcrypt.hash(newPassword, 12);
  const newSid = crypto.randomUUID();

  await prisma.user.update({
    where: { id: user.id },
    data: {
      passwordHash,
      mustChangePassword: false,
      passwordChangedAt: new Date(),
      activeSessionId: newSid,
    },
  });

  await prisma.auditLog.create({
    data: {
      actorId: user.id,
      action: "CHANGE_PASSWORD",
      entityType: "User",
      entityId: user.id,
      metadata: { forced: user.mustChangePassword },
    },
  });

  const payload = {
    sub: user.id,
    email: user.email,
    role: user.role,
    fullName: user.fullName,
    sid: newSid,
  };
  await setAuthCookies(await signAccessToken(payload), await signRefreshToken(payload));

  return NextResponse.json({ ok: true, role: user.role });
}
