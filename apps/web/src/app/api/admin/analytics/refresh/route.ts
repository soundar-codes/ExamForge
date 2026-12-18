import { NextResponse } from "next/server";
import { spawn } from "child_process";
import fs from "fs/promises";
import path from "path";
import { Role } from "@exam/db";
import { requireRole } from "@/lib/auth";

export async function GET() {
  const auth = await requireRole([Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const htmlPath = path.resolve(process.cwd(), "../../analytics/dashboard.html");
  try {
    const html = await fs.readFile(htmlPath, "utf8");
    return new NextResponse(html, { headers: { "Content-Type": "text/html; charset=utf-8" } });
  } catch {
    return NextResponse.json({ error: "Analytics dashboard not generated yet. Click Refresh Analytics." }, { status: 404 });
  }
}

export async function POST() {
  const auth = await requireRole([Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const rootDir = path.resolve(process.cwd(), "../..");
  const child = spawn("bash", ["-c", "python3 analytics/src/etl.py && python3 analytics/src/dashboard.py"], {
    cwd: rootDir,
    detached: true,
    stdio: "ignore",
  });
  child.unref();

  return NextResponse.json({ ok: true, message: "Analytics refresh started in background." });
}
