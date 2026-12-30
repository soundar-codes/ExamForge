import { NextRequest, NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import crypto from "crypto";
import { prisma } from "@exam/db";
import { loginSchema } from "@exam/shared";
import { signAccessToken, signRefreshToken, setAuthCookies } from "@/lib/auth";
import { checkDistributedRateLimit } from "@/lib/rate-limit";

export async function POST(req: NextRequest) {
  const ip = (req.headers.get("x-forwarded-for") || "local").split(",")[0].trim();
  const body = await req.json().catch(() => null);
  const parsed = loginSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid credentials format" }, { status: 400 });
  }

  const { email, password, accessCode } = parsed.data;
  const ident = (email || accessCode || "anon").toLowerCase().trim();
  const [ipRl, acctRl] = await Promise.all([
    checkDistributedRateLimit(`login_ip:${ip}`, 300, 60_000),
    checkDistributedRateLimit(`login_acct:${ip}:${ident}`, 15, 60_000),
  ]);
  if (!ipRl.allowed || !acctRl.allowed) {
    const retryAfterSec = Math.max(ipRl.retryAfterSec || 0, acctRl.retryAfterSec || 0, 1);
    return NextResponse.json(
      { error: `Too many login attempts. Retry in ${retryAfterSec}s` },
      { status: 429 }
    );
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
