import { NextRequest, NextResponse } from "next/server";
import { Document, Packer, Paragraph, TextRun } from "docx";
import { Role } from "@exam/db";
import { requireRole } from "@/lib/auth";
import { build12QuestionExampleText } from "@/lib/question-parser";

export async function GET(req: NextRequest) {
  const auth = await requireRole([Role.TEACHER, Role.ADMIN]);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const format = (req.nextUrl.searchParams.get("format") || "docx").toLowerCase();

  if (format === "csv") {
    const csv = [
      "title,type,subject,topic,difficulty,marks,statement,options,correctAnswer,sampleInput,sampleOutput,hiddenCases,sqlSchema,sqlSeedData",
      '"Sum of Two Numbers",CODING,Programming,Basics,Easy,10,"Read two integers and print their sum.",,,2 3,5,"10 20=>30;-5 8=>3;0 0=>0;100 250=>350;-10 -20=>-30",,',
      '"High Scorers SQL",SQL,DBMS,SELECT,Easy,5,"Display names of students with marks > 75.",,, ,Arun\nBala,,"CREATE TABLE students(id INT, name VARCHAR(100), marks INT);","INSERT INTO students VALUES (1,\'Arun\',80),(2,\'Bala\',90),(3,\'Charan\',70);"',
      '"Python Function Keyword",MCQ_SINGLE,Programming,Basics,Easy,2,"Which keyword defines a function in Python?","function|def|fun|define",B,,,,,',
    ].join("\n");
    return new NextResponse(csv, {
      headers: {
        "Content-Type": "text/csv",
        "Content-Disposition": 'attachment; filename="question-import-template.csv"',
      },
    });
  }

  if (format === "json") {
    const json = {
      questions: [
        {
          title: "Sum of Two Numbers",
          type: "CODING",
          subject: "Programming",
          topic: "Basics",
          difficulty: "Easy",
          marks: 10,
          statement: "Read two integers and print their sum.",
          testCases: [
            { input: "2 3", expectedOutput: "5", isSample: true, isHidden: false },
            { input: "10 20", expectedOutput: "30", isSample: false, isHidden: true },
            { input: "-5 8", expectedOutput: "3", isSample: false, isHidden: true },
            { input: "0 0", expectedOutput: "0", isSample: false, isHidden: true },
            { input: "100 250", expectedOutput: "350", isSample: false, isHidden: true },
            { input: "-10 -20", expectedOutput: "-30", isSample: false, isHidden: true },
          ],
        },
        {
          title: "High Scorers SQL",
          type: "SQL",
          subject: "DBMS",
          topic: "SELECT",
          difficulty: "Easy",
          marks: 5,
          statement: "Display names of students with marks > 75.",
          sqlDialect: "PostgreSQL",
          sqlSchema: "CREATE TABLE students (id INT, name VARCHAR(100), marks INT);",
          sqlSeedData: "INSERT INTO students VALUES (1, 'Arun', 80), (2, 'Bala', 90), (3, 'Charan', 70);",
          testCases: [{ input: "", expectedOutput: "Arun\nBala", isSample: true, isHidden: false }],
        },
      ],
    };
    return new NextResponse(JSON.stringify(json, null, 2), {
      headers: {
        "Content-Type": "application/json",
        "Content-Disposition": 'attachment; filename="question-import-template.json"',
      },
    });
  }

  // docx or example12
  const text = build12QuestionExampleText();
  const lines = format === "example12" ? text.split("\n") : text.split("\n---\n").slice(0, 3).join("\n---\n").split("\n");
  const doc = new Document({
    sections: [
      {
        children: lines.map((line) => new Paragraph({ children: [new TextRun(line)] })),
      },
    ],
  });
  const buf = await Packer.toBuffer(doc);
  const fileName = format === "example12" ? "question-import-example-12.docx" : "question-import-template.docx";
  return new NextResponse(new Uint8Array(buf), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "Content-Disposition": `attachment; filename="${fileName}"`,
    },
  });
}
