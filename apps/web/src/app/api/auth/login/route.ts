import { NextRequest, NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import crypto from "crypto";
import { prisma } from "@exam/db";
import { loginSchema } from "@exam/shared";
import { signAccessToken, signRefreshToken, setAuthCookies } from "@/lib/auth";
import { checkDistributedRateLimit } from "@/lib/rate-limit";

export async function POST(req: NextRequest) {
  const ip = req.headers.get("x-forwarded-for") || "local";
  // A whole class can share a NAT address. Keep a separate guard for repeated
  // attempts against the same identity without storing credentials in Redis.
  const rl = await checkDistributedRateLimit(`login:${ip}`, 300, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: `Too many login attempts. Retry in ${rl.retryAfterSec}s` },
      { status: 429 }
    );
  }

  const body = await req.json().catch(() => null);
  const parsed = loginSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid credentials format" }, { status: 400 });
  }

  const { email, password, accessCode } = parsed.data;
  const identity = accessCode ? "code:" + accessCode.trim() : "email:" + email?.trim().toLowerCase();
  const digest = crypto.createHmac("sha256", process.env.JWT_ACCESS_SECRET || "local").update(identity).digest("hex");
  const limit = await checkDistributedRateLimit(`login:identity:${ip}:${digest}`, 15, 60_000);
  if (!limit.allowed) {
    return NextResponse.json({ error: `Too many login attempts. Retry in ${limit.retryAfterSec}s` }, { status: 429 });
  }
  let user = null;

  if (accessCode) {
    const enrollment = await prisma.examStudent.findUnique({
      where: { accessCode: accessCode.trim() },
      include: { student: { include: { user: true } } },
    });
    if (!enrollment) {
      return NextResponse.json({ error: "Invalid exam access code" }, { status: 401 });
    }
    user = enrollment.student.user;
  } else if (email && password) {
    const found = await prisma.user.findUnique({ where: { email: email.toLowerCase().trim() } });
    if (!found || !(await bcrypt.compare(password, found.passwordHash))) {
      return NextResponse.json({ error: "Invalid email or password" }, { status: 401 });
    }
    user = found;
  } else {
    return NextResponse.json({ error: "Email/password or accessCode required" }, { status: 400 });
  }

  if (!user.isActive || user.deletedAt) {
    return NextResponse.json({ error: "Account is disabled" }, { status: 403 });
  }

  const sid = crypto.randomUUID();
  await prisma.user.update({
    where: { id: user.id },
    data: { activeSessionId: sid },
  });

  await prisma.auditLog.create({
    data: {
      actorId: user.id,
      action: "LOGIN",
      entityType: "User",
      entityId: user.id,
      metadata: { ip, viaAccessCode: Boolean(accessCode) },
    },
  });

  const payload = {
    sub: user.id,
    email: user.email,
    role: user.role,
    fullName: user.fullName,
    sid,
  };

  const accessToken = await signAccessToken(payload);
  const refreshToken = await signRefreshToken(payload);
  await setAuthCookies(accessToken, refreshToken);

  return NextResponse.json({
    user: {
      id: user.id,
      email: user.email,
      role: user.role,
      fullName: user.fullName,
      mustChangePassword: user.mustChangePassword,
    },
  });
}
