import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import crypto from "crypto";
import bcrypt from "bcryptjs";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { prisma, Role } from "@exam/db";
import { signAccessToken, signRefreshToken, setAuthCookies } from "@/lib/auth";

const GOOGLE_JWKS = createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs"));

export async function GET(req: NextRequest) {
  const baseUrl = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  const redirectUri = process.env.GOOGLE_REDIRECT_URI || `${baseUrl}/api/auth/google/callback`;

  if (!clientId || !clientSecret) {
    return NextResponse.redirect(new URL("/login?error=google_not_configured", baseUrl));
  }

  const code = req.nextUrl.searchParams.get("code");
  const state = req.nextUrl.searchParams.get("state");
  const cookieStore = await cookies();
  const savedState = cookieStore.get("oauth_state")?.value;
  const savedNonce = cookieStore.get("oauth_nonce")?.value;
  const codeVerifier = cookieStore.get("oauth_verifier")?.value;

  cookieStore.delete("oauth_state");
  cookieStore.delete("oauth_nonce");
  cookieStore.delete("oauth_verifier");

  if (!code || !state || !savedState || state !== savedState || !codeVerifier) {
    return NextResponse.redirect(new URL("/login?error=google_invalid_state", baseUrl));
  }

  try {
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
        code_verifier: codeVerifier,
      }),
    });

    const tokens = (await tokenRes.json()) as { id_token?: string };
    if (!tokenRes.ok || !tokens.id_token) {
      return NextResponse.redirect(new URL("/login?error=google_token_failed", baseUrl));
    }

    const { payload } = await jwtVerify(tokens.id_token, GOOGLE_JWKS, {
      issuer: ["https://accounts.google.com", "accounts.google.com"],
      audience: clientId,
    });

    if (!payload.email || payload.email_verified !== true || !payload.sub || (savedNonce && payload.nonce !== savedNonce)) {
      return NextResponse.redirect(new URL("/login?error=google_unverified_email", baseUrl));
    }

    const email = String(payload.email).toLowerCase().trim();
    const googleSub = String(payload.sub);

    // Prevent unsafe email-only takeover: look up by googleSub first, then email
    let user = await prisma.user.findUnique({ where: { googleSub } });
    if (!user) {
      const byEmail = await prisma.user.findUnique({ where: { email } });
      if (byEmail) {
        if (byEmail.authProvider === "local" && !byEmail.googleSub) {
          // Do not auto-link local password accounts without explicit verification
          return NextResponse.redirect(new URL("/login?error=google_link_required", baseUrl));
        }
        user = byEmail;
      } else {
        // Create STUDENT account only (never auto-grant ADMIN or TEACHER)
        const randomHash = await bcrypt.hash(crypto.randomBytes(32).toString("hex"), 10);
        user = await prisma.user.create({
          data: {
            email,
            fullName: String(payload.name || email.split("@")[0]),
            passwordHash: randomHash,
            role: Role.STUDENT,
            googleSub,
            authProvider: "google",
            student: { create: { department: "CSE", yearOfStudy: 1 } },
          },
        });
      }
    }

    if (!user.isActive || user.deletedAt) {
      return NextResponse.redirect(new URL("/login?error=account_disabled", baseUrl));
    }

    const sid = crypto.randomUUID();
    await prisma.user.update({ where: { id: user.id }, data: { activeSessionId: sid } });
    await prisma.auditLog.create({
      data: { actorId: user.id, action: "GOOGLE_LOGIN", entityType: "User", entityId: user.id },
    });

    const authPayload = { sub: user.id, email: user.email, role: user.role, fullName: user.fullName, sid };
    await setAuthCookies(await signAccessToken(authPayload), await signRefreshToken(authPayload));

    const dest = user.role === "ADMIN" ? "/admin" : user.role === "TEACHER" ? "/teacher" : "/student";
    return NextResponse.redirect(new URL(dest, baseUrl));
  } catch {
    return NextResponse.redirect(new URL("/login?error=google_auth_failed", baseUrl));
  }
}
