import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export const DEFAULT_MAX_MEDIA_MB = Number(process.env.MAX_MEDIA_UPLOAD_MB || "10");

export const ALLOWED_MEDIA_MIME_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "image/svg+xml",
  "video/mp4",
  "video/webm",
]);

const STORAGE_DIR = path.resolve(process.cwd(), "storage", "question-media");

export function detectMagicMime(buf: Buffer, declaredMime?: string): string | null {
  if (buf.length < 4) return null;

  // PNG: 89 50 4E 47
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return "image/png";
  }
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return "image/jpeg";
  }
  // GIF: GIF87a or GIF89a
  const head6 = buf.subarray(0, 6).toString("ascii");
  if (head6 === "GIF87a" || head6 === "GIF89a") {
    return "image/gif";
  }
  // WebP: RIFF....WEBP
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }
  // MP4: ....ftyp
  if (buf.length >= 12 && buf.subarray(4, 8).toString("ascii") === "ftyp") {
    return "video/mp4";
  }
  // WebM: 1A 45 DF A3
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) {
    return "video/webm";
  }
  // SVG text
  if (declaredMime === "image/svg+xml" || buf.subarray(0, 512).toString("utf8").toLowerCase().includes("<svg")) {
    const text = buf.toString("utf8").trim();
    if (text.includes("<svg") && text.includes("</svg>")) {
      return "image/svg+xml";
    }
  }
  return null;
}

export function detectAnimatedGif(buf: Buffer): boolean {
  const head6 = buf.subarray(0, 6).toString("ascii");
  if (head6 !== "GIF87a" && head6 !== "GIF89a") return false;
  // Count Graphic Control Extension blocks (0x21 0xF9 0x04) or Image Separators (0x2C)
  let gceCount = 0;
  for (let i = 0; i < buf.length - 3; i++) {
    if (buf[i] === 0x21 && buf[i + 1] === 0xf9 && buf[i + 2] === 0x04) {
      gceCount++;
      if (gceCount >= 2) return true;
    }
  }
  return false;
}

export function sanitizeSvg(rawSvg: string): { ok: true; sanitized: string } | { ok: false; error: string } {
  const lower = rawSvg.toLowerCase();
  if (lower.includes("<script") || lower.includes("javascript:") || lower.includes("<foreignobject")) {
    return { ok: false, error: "SVG contains prohibited executable or script content." };
  }
  let cleaned = rawSvg
    .replace(/<\s*(script|foreignObject|iframe|object|embed|applet)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, "")
    .replace(/<\s*(script|foreignObject|iframe|object|embed|applet)[^>]*\/?\s*>/gi, "")
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/(?:href|xlink:href)\s*=\s*(?:"\s*(?:javascript:|data:text\/html|https?:\/\/)[^"]*"|'\s*(?:javascript:|data:text\/html|https?:\/\/)[^']*')/gi, "");

  if (!cleaned.toLowerCase().includes("<svg")) {
    return { ok: false, error: "Invalid SVG document after sanitization." };
  }
  return { ok: true, sanitized: cleaned };
}

export function saveMediaBuffer(buf: Buffer, ext: string): string {
  if (process.env.VERCEL === "1") {
    return `inline:${buf.toString("base64")}`;
  }
  try {
    fs.mkdirSync(STORAGE_DIR, { recursive: true });
    const safeExt = ext.replace(/[^a-z0-9]/gi, "").slice(0, 8) || "bin";
    const key = `${Date.now()}-${crypto.randomBytes(8).toString("hex")}.${safeExt}`;
    const fullPath = path.join(STORAGE_DIR, key);
    fs.writeFileSync(fullPath, buf);
    return key;
  } catch {
    return `inline:${buf.toString("base64")}`;
  }
}

export function readMediaBuffer(storageKey: string): Buffer | null {
  if (storageKey.startsWith("inline:")) {
    return Buffer.from(storageKey.slice("inline:".length), "base64");
  }
  const safeKey = path.basename(storageKey);
  if (safeKey !== storageKey) return null;
  const fullPath = path.join(STORAGE_DIR, safeKey);
  if (!fs.existsSync(fullPath)) return null;
  return fs.readFileSync(fullPath);
}

export function deleteMediaBuffer(storageKey: string): void {
  if (storageKey.startsWith("inline:")) return;
  const safeKey = path.basename(storageKey);
  if (safeKey !== storageKey) return;
  const fullPath = path.join(STORAGE_DIR, safeKey);
  if (fs.existsSync(fullPath)) {
    fs.unlinkSync(fullPath);
  }
}
