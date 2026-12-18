import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import bcrypt from "bcryptjs";
import { prisma, Role } from "@exam/db";
import { requireRole } from "@/lib/auth";
import { publishRealtimeEvent } from "@/lib/queue";
import { z } from "zod";

const actionSchema = z.object({
  action: z.enum(["APPROVE", "REJECT", "RESET_PASSWORD", "COMPLETE"]),
  newPassword: z.string().optional(),
  generateRandom: z.boolean().optional(),
  adminNote: z.string().max(300).optional(),
});

function isStrongTempPassword(pw: string): boolean {
  return pw.length >= 8 && /[A-Za-z]/.test(pw) && /[0-9!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?]/.test(pw);
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRole([Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { id } = await params;
  const body = await req.json().catch(() => null);
  const parsed = actionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  const reqRow = await prisma.passwordResetRequest.findUnique({
    where: { id },
    include: { user: { select: { id: true, role: true, email: true, fullName: true } } },
  });
  if (!reqRow) return NextResponse.json({ error: "Password reset request not found" }, { status: 404 });

  if (reqRow.user.role === Role.ADMIN) {
    return NextResponse.json(
      { error: "Administrator password recovery cannot be processed through this workflow." },
      { status: 403 }
    );
  }

  const { action, newPassword, generateRandom, adminNote } = parsed.data;
  const now = new Date();

  if (action === "APPROVE" || action === "REJECT" || action === "COMPLETE") {
    const nextStatus = action === "APPROVE" ? "Approved" : action === "REJECT" ? "Rejected" : "Completed";
    const updated = await prisma.passwordResetRequest.update({
      where: { id },
      data: {
        status: nextStatus,
        processedById: auth.user!.sub,
        processedAt: now,
        ...(adminNote !== undefined ? { adminNote } : {}),
      },
    });
    await prisma.auditLog.create({
      data: {
        actorId: auth.user!.sub,
        action: `PASSWORD_RESET_${nextStatus.toUpperCase()}`,
        entityType: "PasswordResetRequest",
        entityId: id,
        metadata: { targetUserId: reqRow.userId, status: nextStatus },
      },
    });
    return NextResponse.json({ ok: true, request: updated });
  }

  // RESET_PASSWORD
  let tempPassword = newPassword?.trim() || "";
  let generated = false;
  if (generateRandom || !tempPassword) {
    tempPassword = `${crypto.randomBytes(6).toString("base64url")}!9A`;
    generated = true;
  }
  if (!isStrongTempPassword(tempPassword)) {
    return NextResponse.json(
      { error: "Password must be at least 8 characters and include letters and a number or symbol." },
      { status: 400 }
    );
  }

  const passwordHash = await bcrypt.hash(tempPassword, 12);

  const updated = await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: reqRow.userId },
      data: {
        passwordHash,
        mustChangePassword: true,
        passwordChangedAt: now,
        activeSessionId: null, // Invalidate existing sessions immediately
      },
    });

    const row = await tx.passwordResetRequest.update({
      where: { id },
      data: {
        status: "Completed",
        processedById: auth.user!.sub,
        processedAt: now,
        ...(adminNote !== undefined ? { adminNote } : {}),
      },
    });

    await tx.auditLog.create({
      data: {
        actorId: auth.user!.sub,
        action: "ADMIN_PASSWORD_RESET_COMPLETED",
        entityType: "PasswordResetRequest",
        entityId: id,
        metadata: { targetUserId: reqRow.userId, role: reqRow.user.role },
      },
    });

    return row;
  });

  // Notify the user (NEVER include the password or token in the notification)
  await publishRealtimeEvent(`user:${reqRow.userId}`, "user:password_reset", {
    message: "Your password has been reset by an administrator. Please sign in and set a new password.",
    ts: Date.now(),
  });

  return NextResponse.json({
    ok: true,
    request: updated,
    ...(generated ? { oneTimeTempPassword: tempPassword } : {}),
  });
}
