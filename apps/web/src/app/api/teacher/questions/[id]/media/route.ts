import { NextRequest, NextResponse } from "next/server";
import { prisma, Role } from "@exam/db";
import { requireRole } from "@/lib/auth";
import {
  ALLOWED_MEDIA_MIME_TYPES,
  DEFAULT_MAX_MEDIA_MB,
  deleteMediaBuffer,
  detectAnimatedGif,
  detectMagicMime,
  sanitizeSvg,
  saveMediaBuffer,
} from "@/lib/media-security";
import { z } from "zod";

const updateAnimSchema = z.object({
  action: z.literal("UPDATE_ANIMATION_CONFIG"),
  animationConfig: z.object({
    algorithm: z.string().min(1),
    sampleInput: z.string().optional(),
    title: z.string().optional(),
    isSolutionRevealing: z.boolean().default(false),
    staffApproved: z.boolean().default(false),
    pointerLabels: z.record(z.string(), z.string()).optional(),
  }),
});

const updateMetaSchema = z.object({
  action: z.literal("UPDATE_MEDIA_META"),
  mediaId: z.string().min(1),
  caption: z.string().optional(),
  altText: z.string().optional(),
  maxWidthPx: z.number().int().min(120).max(1200).optional(),
  displayOrder: z.number().int().min(0).optional(),
  isSolutionRevealing: z.boolean().optional(),
  staffApproved: z.boolean().optional(),
});

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRole([Role.TEACHER, Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { id: questionId } = await params;
  const question = await prisma.question.findUnique({
    where: { id: questionId },
    select: {
      id: true,
      animationConfig: true,
      mediaAssets: { orderBy: [{ displayOrder: "asc" }, { createdAt: "asc" }] },
    },
  });
  if (!question) return NextResponse.json({ error: "Question not found" }, { status: 404 });

  return NextResponse.json({
    animationConfig: question.animationConfig,
    mediaAssets: question.mediaAssets.map((m) => ({
      ...m,
      url: `/api/media/${m.id}`,
    })),
  });
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRole([Role.TEACHER, Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { id: questionId } = await params;
  const question = await prisma.question.findUnique({ where: { id: questionId }, select: { id: true } });
  if (!question) return NextResponse.json({ error: "Question not found" }, { status: 404 });

  const contentType = req.headers.get("content-type") || "";
  if (contentType.includes("multipart/form-data")) {
    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) {
      return NextResponse.json({ error: "Missing file field" }, { status: 400 });
    }
    const maxBytes = DEFAULT_MAX_MEDIA_MB * 1024 * 1024;
    if (file.size === 0 || file.size > maxBytes) {
      return NextResponse.json(
        { error: `File size must be between 1 byte and ${DEFAULT_MAX_MEDIA_MB} MB.` },
        { status: 400 }
      );
    }

    let buf = Buffer.from(await file.arrayBuffer());
    const detectedMime = detectMagicMime(buf, file.type);
    if (!detectedMime || !ALLOWED_MEDIA_MIME_TYPES.has(detectedMime)) {
      return NextResponse.json(
        { error: "Unsupported or invalid media file content. Allowed: PNG, JPEG, WebP, GIF, SVG, MP4, WebM." },
        { status: 400 }
      );
    }

    if (detectedMime === "image/svg+xml") {
      const san = sanitizeSvg(buf.toString("utf8"));
      if (!san.ok) {
        return NextResponse.json({ error: san.error }, { status: 400 });
      }
      buf = Buffer.from(san.sanitized, "utf8");
    }

    const isAnimatedGif = detectedMime === "image/gif" ? detectAnimatedGif(buf) : false;
    const extMap: Record<string, string> = {
      "image/png": "png",
      "image/jpeg": "jpg",
      "image/webp": "webp",
      "image/gif": "gif",
      "image/svg+xml": "svg",
      "video/mp4": "mp4",
      "video/webm": "webm",
    };

    const storageKey = saveMediaBuffer(buf, extMap[detectedMime] || "bin");
    const caption = String(form.get("caption") || "");
    const altText = String(form.get("altText") || file.name || "Question illustration");
    const isSolutionRevealing = form.get("isSolutionRevealing") === "true";
    const staffApproved = form.get("staffApproved") !== "false";

    const created = await prisma.questionMedia.create({
      data: {
        questionId,
        fileName: file.name || `media.${extMap[detectedMime]}`,
        mimeType: detectedMime,
        fileSizeBytes: buf.length,
        storageKey,
        caption,
        altText,
        isAnimatedGif,
        isSolutionRevealing,
        staffApproved,
      },
    });

    return NextResponse.json({
      ok: true,
      media: { ...created, url: `/api/media/${created.id}` },
    });
  }

  const body = await req.json().catch(() => null);
  const animParsed = updateAnimSchema.safeParse(body);
  if (animParsed.success) {
    await prisma.question.update({
      where: { id: questionId },
      data: { animationConfig: animParsed.data.animationConfig as never },
    });
    return NextResponse.json({ ok: true, animationConfig: animParsed.data.animationConfig });
  }

  const metaParsed = updateMetaSchema.safeParse(body);
  if (metaParsed.success) {
    const d = metaParsed.data;
    const updated = await prisma.questionMedia.update({
      where: { id: d.mediaId, questionId },
      data: {
        ...(d.caption !== undefined ? { caption: d.caption } : {}),
        ...(d.altText !== undefined ? { altText: d.altText } : {}),
        ...(d.maxWidthPx !== undefined ? { maxWidthPx: d.maxWidthPx } : {}),
        ...(d.displayOrder !== undefined ? { displayOrder: d.displayOrder } : {}),
        ...(d.isSolutionRevealing !== undefined ? { isSolutionRevealing: d.isSolutionRevealing } : {}),
        ...(d.staffApproved !== undefined ? { staffApproved: d.staffApproved } : {}),
      },
    });
    return NextResponse.json({ ok: true, media: { ...updated, url: `/api/media/${updated.id}` } });
  }

  return NextResponse.json({ error: "Invalid request payload" }, { status: 400 });
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRole([Role.TEACHER, Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { id: questionId } = await params;
  const mediaId = req.nextUrl.searchParams.get("mediaId");
  if (!mediaId) return NextResponse.json({ error: "mediaId query param required" }, { status: 400 });

  const existing = await prisma.questionMedia.findFirst({ where: { id: mediaId, questionId } });
  if (!existing) return NextResponse.json({ error: "Media not found" }, { status: 404 });

  deleteMediaBuffer(existing.storageKey);
  await prisma.questionMedia.delete({ where: { id: existing.id } });
  return NextResponse.json({ ok: true });
}
