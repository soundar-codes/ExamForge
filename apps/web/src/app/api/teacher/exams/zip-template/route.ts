import { NextResponse } from "next/server";
import JSZip from "jszip";
import { Role } from "@exam/db";
import { requireRole } from "@/lib/auth";

export async function GET() {
  const auth = await requireRole([Role.TEACHER, Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const zip = new JSZip();
  zip.file(
    "manifest.json",
    JSON.stringify(
      {
        exam: {
          title: "Programming Assessment (ZIP Template)",
          subject: "Computer Science",
          description: "Complete assessment imported from ZIP package.",
          durationMinutes: 90,
          totalMarks: 25,
          examType: "Weekly Quiz",
          passPercentage: 40,
          maxViolations: 5,
          requireCamera: true,
        },
        questions: [
          { id: "Q001", file: "questions/Q001.json", order: 1 },
          { id: "Q002", file: "questions/Q002.json", order: 2 },
          { id: "Q003", file: "questions/Q003.json", order: 3 },
        ],
      },
      null,
      2
    )
  );

  zip.file(
    "questions/Q001.json",
    JSON.stringify(
      {
        title: "Sum of Two Integers",
        type: "CODING",
        subject: "Computer Science",
        topic: "Basics",
        difficulty: "Easy",
        marks: 10,
        statement: "Read two integers A and B and print A + B.",
        allowedLanguages: ["python", "java", "c", "cpp", "javascript"],
      },
      null,
      2
    )
  );

  zip.file("testcases/Q001/sample/1.in", "2 3\n");
  zip.file("testcases/Q001/sample/1.out", "5\n");
  zip.file("testcases/Q001/hidden/1.in", "10 20\n");
  zip.file("testcases/Q001/hidden/1.out", "30\n");
  zip.file("testcases/Q001/hidden/2.in", "-5 8\n");
  zip.file("testcases/Q001/hidden/2.out", "3\n");
  zip.file("testcases/Q001/hidden/3.in", "0 0\n");
  zip.file("testcases/Q001/hidden/3.out", "0\n");
  zip.file("testcases/Q001/hidden/4.in", "100 250\n");
  zip.file("testcases/Q001/hidden/4.out", "350\n");
  zip.file("testcases/Q001/hidden/5.in", "-10 -20\n");
  zip.file("testcases/Q001/hidden/5.out", "-30\n");

  zip.file(
    "questions/Q002.json",
    JSON.stringify(
      {
        title: "SQL High Scorers",
        type: "SQL",
        subject: "DBMS",
        topic: "SELECT",
        difficulty: "Easy",
        marks: 10,
        sqlDialect: "PostgreSQL",
        sqlSchema: "CREATE TABLE students (id INT, name VARCHAR(100), marks INT);",
        sqlSeedData: "INSERT INTO students VALUES (1, 'Arun', 80), (2, 'Bala', 90), (3, 'Charan', 70);",
        statement: "Display names of students who scored more than 75.",
        testCases: [{ input: "", expectedOutput: "Arun\nBala", isSample: true, isHidden: false }],
      },
      null,
      2
    )
  );

  zip.file(
    "questions/Q003.json",
    JSON.stringify(
      {
        title: "Python Function Keyword",
        type: "MCQ_SINGLE",
        subject: "Programming",
        topic: "Basics",
        difficulty: "Easy",
        marks: 5,
        statement: "Which keyword defines a function in Python?",
        mcqOptions: [
          { label: "function", isCorrect: false },
          { label: "def", isCorrect: true },
          { label: "fun", isCorrect: false },
          { label: "define", isCorrect: false },
        ],
      },
      null,
      2
    )
  );

  const buf = await zip.generateAsync({ type: "nodebuffer" });
  return new NextResponse(new Uint8Array(buf), {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": 'attachment; filename="exam-package-template.zip"',
    },
  });
}
