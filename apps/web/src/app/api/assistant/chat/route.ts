import { NextRequest, NextResponse } from "next/server";
import { Role } from "@exam/db";
import { requireRole } from "@/lib/auth";
import { z } from "zod";

const chatSchema = z.object({
  message: z.string().min(1).max(2000),
  currentPath: z.string().max(200).optional(),
  history: z
    .array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().max(2000) }))
    .max(10)
    .optional(),
});

interface HelpEntry {
  keywords: string[];
  roles: ("TEACHER" | "ADMIN")[];
  title: string;
  steps: string;
  links: { label: string; href: string }[];
}

const HELP_KB: HelpEntry[] = [
  {
    keywords: ["zip", "package", "20 questions", "upload test"],
    roles: ["TEACHER", "ADMIN"],
    title: "Upload a Test ZIP Package",
    steps:
      "1. Go to Exams & Scheduling (/teacher/exams).\n2. Click 'Upload Test ZIP' (download the template first if needed: manifest.json + questions/*.json + optional testcases/<id>/sample|hidden).\n3. Review all extracted questions in the preview table, edit or remove items if needed.\n4. Configure exam title, duration, and schedule, then click 'Create Test' to create ONE exam containing all approved questions.",
    links: [{ label: "Exams & Scheduling", href: "/teacher/exams" }],
  },
  {
    keywords: ["hidden", "test case", "5", "coding question", "create question"],
    roles: ["TEACHER", "ADMIN"],
    title: "Coding Questions & Minimum 5 Hidden Test Cases",
    steps:
      "1. Open Question Bank (/teacher/questions) and click 'Create Question'.\n2. Select type CODING, fill in title, statement, difficulty, and marks.\n3. Add at least 1 Sample test case and at least 5 Hidden test cases (you can also use Bulk JSON/CSV upload).\n4. Click 'Save Question'. Hidden test cases are never sent to students.",
    links: [{ label: "Question Bank", href: "/teacher/questions" }],
  },
  {
    keywords: ["sql", "database", "dialect", "query"],
    roles: ["TEACHER", "ADMIN"],
    title: "Creating SQL Questions",
    steps:
      "1. Open Question Bank (/teacher/questions) -> Create Question -> Type: SQL.\n2. Enter Dialect (e.g. PostgreSQL), Schema SQL (CREATE TABLE ...), Initial Data SQL (INSERT INTO ...), and at least 1 valid expected output test case.\n3. Student queries run in an isolated in-memory database; DDL/DML like DROP/DELETE/UPDATE are blocked.",
    links: [{ label: "Question Bank", href: "/teacher/questions" }],
  },
  {
    keywords: ["leetcode", "codechef", "hackerrank", "platform", "links"],
    roles: ["TEACHER", "ADMIN"],
    title: "Import from Coding Platforms",
    steps:
      "1. Open Exams & Scheduling (/teacher/exams) -> 'Import from Coding Platforms'.\n2. Choose LeetCode, CodeChef, or HackerRank and paste problem URLs (one per line).\n3. Click 'Fetch Questions'. Public metadata is imported respectfully; where a platform restricts content or test cases, supply authorized statement & 5+ hidden test cases in the review panel, then click 'Create Exam'.",
    links: [{ label: "Exams & Scheduling", href: "/teacher/exams" }],
  },
  {
    keywords: ["schedule", "date", "time", "timezone", "auto", "activate"],
    roles: ["TEACHER", "ADMIN"],
    title: "Scheduling an Exam",
    steps:
      "1. Open Exams & Scheduling (/teacher/exams).\n2. Select the exam date, start time, end time, and duration (default timezone: Asia/Kolkata).\n3. Enrolled students see the exam in Upcoming Exams with a live countdown and are automatically moved to Live Exams at start time without needing to refresh.",
    links: [{ label: "Exams & Scheduling", href: "/teacher/exams" }],
  },
  {
    keywords: ["reassign", "retake", "absent", "failed", "terminated"],
    roles: ["TEACHER", "ADMIN"],
    title: "Reassigning an Exam",
    steps:
      "1. Open Exams & Scheduling (/teacher/exams) and click 'Reassign' on the exam.\n2. Choose target students (All, Selected, Not Attempted, Failed, Absent, Terminated, or Submitted) and set the new availability window.\n3. Reassignment creates a new attempt allowance and notifies students without overwriting previous attempts or results.",
    links: [{ label: "Exams & Scheduling", href: "/teacher/exams" }],
  },
  {
    keywords: ["monitor", "violation", "camera", "proctor", "alert"],
    roles: ["TEACHER", "ADMIN"],
    title: "Live Monitoring & Proctoring",
    steps:
      "1. Open Exams & Scheduling -> click 'Live Monitor' on an exam.\n2. View active students, camera status (Active, Disconnected, Recovery in progress, Recovered), and violation timeline.\n3. Technical warnings are separated from confirmed violations; attempts auto-terminate at the configured max violations threshold.",
    links: [{ label: "Exams & Scheduling", href: "/teacher/exams" }],
  },
  {
    keywords: ["result", "publish", "export", "csv", "pdf", "report"],
    roles: ["TEACHER", "ADMIN"],
    title: "Publishing Results & Exporting Reports",
    steps:
      "1. Open Exams & Scheduling -> click 'Results' on an exam.\n2. Review scores, plagiarism pairs, and item analysis.\n3. Click 'Publish Results' to grant students access, or 'Unpublish' to revoke access. Use CSV/PDF export buttons for downloadable reports.",
    links: [{ label: "Exams & Scheduling", href: "/teacher/exams" }],
  },
  {
    keywords: ["user", "student", "teacher", "password", "reset", "role", "import"],
    roles: ["ADMIN"],
    title: "User & Student Management (Admin)",
    steps:
      "1. Open User Management (/admin/users).\n2. Create users, import student rosters via CSV, activate/deactivate accounts, assign roles, or reset passwords (all actions are audit-logged).",
    links: [{ label: "User Management", href: "/admin/users" }],
  },
  {
    keywords: ["worker", "health", "redis", "queue", "audit", "settings", "platform"],
    roles: ["ADMIN"],
    title: "Platform Health, Worker Status & Audit Logs (Admin)",
    steps:
      "1. Open Admin Overview (/admin) to inspect PostgreSQL, Redis, BullMQ worker queue depth, and recent audit logs.\n2. Use Analytics (/admin/analytics) for DuckDB/dbt warehouse dashboards.",
    links: [
      { label: "Admin Overview", href: "/admin" },
      { label: "Analytics", href: "/admin/analytics" },
    ],
  },
];

function retrieveHelp(query: string, role: "TEACHER" | "ADMIN", currentPath?: string): HelpEntry[] {
  const q = query.toLowerCase();
  const scored = HELP_KB.filter((e) => e.roles.includes(role)).map((e) => {
    let score = 0;
    for (const kw of e.keywords) {
      if (q.includes(kw)) score += 2;
    }
    if (currentPath && e.links.some((l) => currentPath.startsWith(l.href))) score += 1;
    return { entry: e, score };
  });
  scored.sort((a, b) => b.score - a.score);
  return scored.filter((s) => s.score > 0).slice(0, 2).map((s) => s.entry);
}

export async function POST(req: NextRequest) {
  const auth = await requireRole([Role.TEACHER, Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const body = await req.json().catch(() => null);
  const parsed = chatSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid assistant request" }, { status: 400 });
  }

  const role = auth.user!.role as "TEACHER" | "ADMIN";
  const { message, currentPath } = parsed.data;
  const matches = retrieveHelp(message, role, currentPath);

  const links = Array.from(
    new Map(matches.flatMap((m) => m.links).map((l) => [l.href, l])).values()
  );

  const contextText = matches.length
    ? matches.map((m) => `### ${m.title}\n${m.steps}`).join("\n\n")
    : "No exact documentation section matched. Available areas: Question Bank (/teacher/questions), Exams & Scheduling (/teacher/exams), ZIP Import, Coding Platform Import, Live Monitor, Results" +
      (role === "ADMIN" ? ", User Management (/admin/users), Admin Overview (/admin)." : ".");

  const openAiKey = process.env.OPENAI_API_KEY;
  const geminiKey = process.env.GEMINI_API_KEY;

  if (!openAiKey && !geminiKey) {
    return NextResponse.json({
      configRequired: true,
      reply:
        `AI provider credentials (OPENAI_API_KEY or GEMINI_API_KEY) are not configured in this environment.\n\nGrounded Platform Documentation (${role} • ${currentPath || "/"}):\n\n${contextText}`,
      links,
    });
  }

  try {
    if (openAiKey) {
      const resp = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${openAiKey}`,
        },
        body: JSON.stringify({
          model: process.env.OPENAI_MODEL || "gpt-4o-mini",
          temperature: 0.2,
          messages: [
            {
              role: "system",
              content: `You are Exam Platform Assistant for role ${role} on page ${currentPath || "/"}. Answer strictly using the provided platform documentation. Never invent routes, buttons, or execute actions.`,
            },
            { role: "user", content: `Documentation:\n${contextText}\n\nUser Question: ${message}` },
          ],
        }),
        signal: AbortSignal.timeout(12000),
      });
      if (resp.ok) {
        const json = (await resp.json()) as { choices?: { message?: { content?: string } }[] };
        const reply = json.choices?.[0]?.message?.content?.trim();
        if (reply) return NextResponse.json({ configRequired: false, reply, links });
      }
    }

    if (geminiKey) {
      const resp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(geminiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [
              {
                role: "user",
                parts: [
                  {
                    text: `You are Exam Platform Assistant for role ${role} on page ${currentPath || "/"}. Answer strictly using this platform documentation:\n${contextText}\n\nQuestion: ${message}`,
                  },
                ],
              },
            ],
          }),
          signal: AbortSignal.timeout(12000),
        }
      );
      if (resp.ok) {
        const json = (await resp.json()) as {
          candidates?: { content?: { parts?: { text?: string }[] } }[];
        };
        const reply = json.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
        if (reply) return NextResponse.json({ configRequired: false, reply, links });
      }
    }
  } catch {
    // Fallback to grounded docs with clear error notice
  }

  return NextResponse.json({
    configRequired: true,
    reply: `External AI provider call failed or timed out. Grounded Platform Documentation:\n\n${contextText}`,
    links,
  });
}
