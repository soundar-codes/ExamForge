import { NextRequest, NextResponse } from "next/server";
import { prisma, Role } from "@exam/db";
import { requireRole } from "@/lib/auth";
import { checkRateLimit } from "@/lib/rate-limit";
import { z } from "zod";

const MAX_DATA_URL_LEN = 700_000; // ~512 KB base64 image

function sanitizeAttachmentUrl(raw?: string | null): string | null {
  if (!raw || !raw.trim()) return null;
  const v = raw.trim();
  if (v.length > MAX_DATA_URL_LEN) {
    throw new Error("Attachment image exceeds 500 KB limit.");
  }
  if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(v)) {
    return v;
  }
  throw new Error("Unsupported attachment format. Use PNG, JPG, WEBP, or GIF.");
}

const feedbackSchema = z.object({
  fullName: z.string().trim().min(2).max(100).optional(),
  department: z.string().trim().max(80).optional().nullable(),
  yearOfStudy: z.number().int().min(1).max(6).optional().nullable(),
  title: z.string().trim().min(3, "Feedback title is required").max(140).optional(),
  rating: z.number().int().min(1).max(5),
  comment: z.string().trim().min(10, "Review must be at least 10 characters").max(500),
  anonymous: z.boolean().optional(),
  attachmentUrl: z.string().optional().nullable(),
});

export async function GET(req: NextRequest) {
  const all = req.nextUrl.searchParams.get("all") === "1";
  const featured = await prisma.userFeedback.findMany({
    where: {
      status: "APPROVED",
      ...(all ? {} : { isFeatured: true }),
    },
    orderBy: [{ isFeatured: "desc" }, { createdAt: "desc" }],
    take: all ? 50 : 3,
    select: {
      id: true,
      displayName: true,
      role: true,
      department: true,
      yearOfStudy: true,
      title: true,
      rating: true,
      comment: true,
      createdAt: true,
    },
  });

  let reviews = featured;
  if (!all && reviews.length === 0) {
    reviews = await prisma.userFeedback.findMany({
      where: { status: "APPROVED", rating: { gte: 4 } },
      orderBy: { createdAt: "desc" },
      take: 3,
      select: {
        id: true,
        displayName: true,
        role: true,
        department: true,
        yearOfStudy: true,
        title: true,
        rating: true,
        comment: true,
        createdAt: true,
      },
    });
  }

  const totalApproved = await prisma.userFeedback.count({ where: { status: "APPROVED" } });
  return NextResponse.json({
    reviews,
    totalApproved,
    hasRealReviews: reviews.length > 0,
  }, { headers: { "Cache-Control": "public, max-age=0, s-maxage=30" } });
}

export async function POST(req: NextRequest) {
  const auth = await requireRole([Role.STUDENT, Role.TEACHER]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const rl = checkRateLimit(`feedback:${auth.user!.sub}`, 2, 60_000);
  if (!rl.allowed) {
    return NextResponse.json({ error: `Please wait ${rl.retryAfterSec}s before submitting again.` }, { status: 429 });
  }

  const body = await req.json().catch(() => null);
  const parsed = feedbackSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid feedback" }, { status: 400 });
  }

  let safeAttachment: string | null = null;
  try {
    safeAttachment = sanitizeAttachmentUrl(parsed.data.attachmentUrl);
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Invalid attachment" }, { status: 400 });
  }

  const existing = await prisma.userFeedback.findFirst({
    where: {
      userId: auth.user!.sub,
      status: { in: ["PENDING", "APPROVED"] },
    },
    select: { id: true },
  });
  if (existing) {
    return NextResponse.json({ error: "You have already submitted feedback." }, { status: 409 });
  }

  const strip = (s: string) => s.replace(/<[^>]+>/g, "").trim();
  const displayName = parsed.data.anonymous
    ? `Verified ${auth.user!.role === "TEACHER" ? "Teacher" : "Student"}`
    : strip(parsed.data.fullName || auth.user!.fullName);

  const created = await prisma.userFeedback.create({
    data: {
      userId: auth.user!.sub,
      displayName,
      role: auth.user!.role,
      department: parsed.data.department ? strip(parsed.data.department) : null,
      yearOfStudy: auth.user!.role === "STUDENT" ? (parsed.data.yearOfStudy ?? null) : null,
      title: parsed.data.title ? strip(parsed.data.title) : null,
      rating: parsed.data.rating,
      comment: strip(parsed.data.comment),
      attachmentUrl: safeAttachment,
      status: "PENDING",
    },
    select: { id: true, status: true, createdAt: true },
  });

  return NextResponse.json({
    ok: true,
    feedback: created,
    message: "Thank you! Your feedback has been submitted for administrator review.",
  });
}
