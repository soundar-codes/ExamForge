import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@exam/db";
import { getRedis, publishRealtimeEvent } from "@/lib/queue";

async function checkForgotRateLimit(key: string, max: number, windowSeconds: number): Promise<boolean> {
  const redis = getRedis();
  const fullKey = `rate:${key}`;
  const count = await redis.incr(fullKey);
  if (count === 1) {
    await redis.expire(fullKey, windowSeconds);
  }
  return count <= max;
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const rawIdentifier = String(body?.identifier ?? body?.email ?? "").trim();
    const reason = typeof body?.reason === "string" ? body.reason.trim().slice(0, 500) : null;

    if (!rawIdentifier || rawIdentifier.length < 2 || rawIdentifier.length > 200) {
      return NextResponse.json(
        { error: "Please enter a valid email address or register number." },
        { status: 400 }
      );
    }

    const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
    const ipAllowed = await checkForgotRateLimit(`forgot-ip:${ip}`, 10, 900).catch(() => true);
    const idAllowed = await checkForgotRateLimit(`forgot-id:${rawIdentifier.toLowerCase()}`, 5, 900).catch(() => true);
    if (!ipAllowed || !idAllowed) {
      return NextResponse.json(
        { error: "Too many password reset requests. Please try again later." },
        { status: 429 }
      );
    }

    const normalizedEmail = rawIdentifier.toLowerCase();
    let user = await prisma.user.findUnique({
      where: { email: normalizedEmail },
      select: { id: true, fullName: true, email: true, role: true, isActive: true },
    });

    if (!user) {
      const student = await prisma.student.findFirst({
        where: { rollNumber: { equals: rawIdentifier, mode: "insensitive" } },
        include: {
          user: { select: { id: true, fullName: true, email: true, role: true, isActive: true } },
        },
      });
      user = student?.user ?? null;
    }

    if (user && user.isActive) {
      const existingPending = await prisma.passwordResetRequest.findFirst({
        where: {
          userId: user.id,
          status: "Pending",
        },
        orderBy: { createdAt: "desc" },
      });

      let requestRecord;
      if (existingPending) {
        requestRecord = await prisma.passwordResetRequest.update({
          where: { id: existingPending.id },
          data: {
            ...(reason ? { reason } : { updatedAt: new Date() }),
          },
        });
      } else {
        requestRecord = await prisma.passwordResetRequest.create({
          data: {
            userId: user.id,
            reason: reason || null,
            status: "Pending",
          },
        });
      }

      await prisma.auditLog.create({
        data: {
          actorId: user.id,
          action: "PASSWORD_RESET_REQUESTED",
          entityType: "PasswordResetRequest",
          entityId: requestRecord.id,
          metadata: { role: user.role, deduplicated: Boolean(existingPending) },
        },
      });

      await publishRealtimeEvent("role:ADMIN", "admin:password_reset_request", {
        requestId: requestRecord.id,
        userId: user.id,
        fullName: user.fullName,
        email: user.email,
        role: user.role,
        createdAt: requestRecord.createdAt.toISOString(),
      }).catch(() => {});
    }

    return NextResponse.json({
      ok: true,
      message:
        "If an active account matches your email or register number, a password reset request has been submitted to your administrator.",
    });
  } catch {
    return NextResponse.json({ error: "Unable to process password reset request." }, { status: 400 });
  }
}
