import { NextRequest, NextResponse } from "next/server";
import { prisma, Role } from "@exam/db";
import { getSessionUser, requireRole } from "@/lib/auth";
import { checkRateLimit } from "@/lib/rate-limit";
import { z } from "zod";

const ISSUE_CATEGORIES = [
  "Login problem",
  "Exam scheduling problem",
  "Question display problem",
  "Coding compiler problem",
  "Submission problem",
  "Timer problem",
  "Image or document upload problem",
  "UI/UX problem",
  "Performance issue",
  "Security concern",
  "Other",
] as const;

const MAX_DATA_URL_LEN = 700_000;

function sanitizeAttachmentUrl(raw?: string | null): string | null {
  if (!raw || !raw.trim()) return null;
  const v = raw.trim();
  if (v.length > MAX_DATA_URL_LEN) {
    throw new Error("Screenshot attachment exceeds 500 KB limit.");
  }
  if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(v)) {
    return v;
  }
  throw new Error("Unsupported screenshot format. Use PNG, JPG, WEBP, or GIF.");
}

const issueSchema = z.object({
  reporterName: z.string().trim().max(100).optional().nullable(),
  contactInfo: z.string().trim().max(140).optional().nullable(),
  role: z.enum(["STUDENT", "TEACHER", "ADMIN", "GUEST"]).default("STUDENT"),
  category: z.enum(ISSUE_CATEGORIES),
  title: z.string().trim().min(4, "Issue title must be at least 4 characters").max(160),
  description: z.string().trim().min(10, "Description must be at least 10 characters").max(2000),
  expectedBehavior: z.string().trim().max(1000).optional().nullable(),
  actualBehavior: z.string().trim().max(1000).optional().nullable(),
  browserInfo: z.string().trim().max(300).optional().nullable(),
  attachmentUrl: z.string().optional().nullable(),
});

// Strict Admin-only GET: ordinary users cannot access private issue reports
export async function GET() {
  const auth = await requireRole([Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const issues = await prisma.issueReport.findMany({
    orderBy: { createdAt: "desc" },
    take: 100,
  });
  return NextResponse.json({ issues });
}

export async function POST(req: NextRequest) {
  const session = await getSessionUser();
  const ip = req.headers.get("x-forwarded-for") || "local";
  const rl = checkRateLimit(`issue-report:${session?.sub || ip}`, 3, 60_000);
  if (!rl.allowed) {
    return NextResponse.json({ error: `Please wait ${rl.retryAfterSec}s before submitting another report.` }, { status: 429 });
  }

  const body = await req.json().catch(() => null);
  const parsed = issueSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid issue report" }, { status: 400 });
  }

  let safeAttachment: string | null = null;
  try {
    safeAttachment = sanitizeAttachmentUrl(parsed.data.attachmentUrl);
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Invalid attachment" }, { status: 400 });
  }

  const strip = (s: string) => s.replace(/<[^>]+>/g, "").trim();
  const cleanTitle = strip(parsed.data.title);

  // Prevent duplicate spam within 5 minutes
  const dup = await prisma.issueReport.findFirst({
    where: {
      title: cleanTitle,
      category: parsed.data.category,
      createdAt: { gt: new Date(Date.now() - 5 * 60_000) },
    },
    select: { id: true },
  });
  if (dup) {
    return NextResponse.json({ error: "A similar issue report was just submitted." }, { status: 409 });
  }

  const created = await prisma.issueReport.create({
    data: {
      userId: session?.sub ?? null,
      reporterName: parsed.data.reporterName ? strip(parsed.data.reporterName) : null,
      contactInfo: parsed.data.contactInfo ? strip(parsed.data.contactInfo) : null,
      role: session?.role || parsed.data.role,
      category: parsed.data.category,
      title: cleanTitle,
      description: strip(parsed.data.description),
      expectedBehavior: parsed.data.expectedBehavior ? strip(parsed.data.expectedBehavior) : null,
      actualBehavior: parsed.data.actualBehavior ? strip(parsed.data.actualBehavior) : null,
      browserInfo: parsed.data.browserInfo ? strip(parsed.data.browserInfo) : null,
      attachmentUrl: safeAttachment,
      status: "NEW",
    },
    select: { id: true, status: true, createdAt: true },
  });

  return NextResponse.json({
    ok: true,
    issue: created,
    message: "Issue report submitted securely. Our technical team will review it.",
  }, { status: 201 });
}
