import { PrismaClient, Role, QuestionType, Difficulty, ExamStatus } from "@prisma/client";
import bcrypt from "bcryptjs";

const prisma = new PrismaClient();

async function main() {
  console.log("Seeding Exam Platform database...");

  const adminPass = await bcrypt.hash("Admin@123", 10);
  const teacherPass = await bcrypt.hash("Teacher@123", 10);
  const studentPass = await bcrypt.hash("Student@123", 10);

  // 1. Admin
  await prisma.user.upsert({
    where: { email: "admin@exam.local" },
    update: {},
    create: {
      email: "admin@exam.local",
      passwordHash: adminPass,
      role: Role.ADMIN,
      fullName: "Platform Admin",
    },
  });

  // 2. Teachers
  const teacherUsers = [
    { email: "teacher1@exam.local", fullName: "Dr. Ananya Rao", department: "CSE" },
    { email: "teacher2@exam.local", fullName: "Prof. Vikram Mehta", department: "ECE" },
  ];

  const teachers: { id: string; userId: string }[] = [];
  for (const t of teacherUsers) {
    const user = await prisma.user.upsert({
      where: { email: t.email },
      update: {},
      create: {
        email: t.email,
        passwordHash: teacherPass,
        role: Role.TEACHER,
        fullName: t.fullName,
        teacher: { create: { department: t.department } },
      },
      include: { teacher: true },
    });
    if (user.teacher) teachers.push(user.teacher);
  }

  // 3. 20 Students
  const departments = ["CSE", "ECE", "IT", "AI&DS"];
  const students: { id: string; userId: string; email: string }[] = [];
  for (let i = 1; i <= 20; i++) {
    const email = `student${i}@exam.local`;
    const user = await prisma.user.upsert({
      where: { email },
      update: {},
      create: {
        email,
        passwordHash: studentPass,
        role: Role.STUDENT,
        fullName: `Student ${i}`,
        student: {
          create: {
            rollNumber: `2026CS${String(i).padStart(3, "0")}`,
            department: departments[(i - 1) % departments.length],
            yearOfStudy: ((i - 1) % 4) + 1,
          },
        },
      },
      include: { student: true },
    });
    if (user.student) students.push({ id: user.student.id, userId: user.id, email });
  }

  // 4. Global Code Templates for all 5 languages
  const existingGlobal = await prisma.codeTemplate.count({ where: { scope: "GLOBAL" } });
  if (existingGlobal === 0) {
    await prisma.codeTemplate.createMany({
      data: [
        {
          scope: "GLOBAL",
          language: "python",
          headCode: "",
          bodyCode: "def main():\n    pass\n\nif __name__ == \"__main__\":\n    main()\n",
          tailCode: "",
        },
        {
          scope: "GLOBAL",
          language: "javascript",
          headCode: "",
          bodyCode: "'use strict';\nconst fs = require('fs');\n\nfunction main() {\n  const input = fs.readFileSync(0, 'utf8').trim();\n}\n\nmain();\n",
          tailCode: "",
        },
        {
          scope: "GLOBAL",
          language: "cpp",
          headCode: "",
          bodyCode: "#include <bits/stdc++.h>\nusing namespace std;\n\nint main() {\n\n    return 0;\n}\n",
          tailCode: "",
        },
        {
          scope: "GLOBAL",
          language: "c",
          headCode: "#include <stdio.h>\n#include <stdlib.h>\n",
          bodyCode: "void {{function_name}}(void) {\n    // Write your solution here\n}\n",
          tailCode: "\nint main(void) {\n    {{function_name}}();\n    return 0;\n}\n",
        },
        {
          scope: "GLOBAL",
          language: "java",
          headCode: "",
          bodyCode: "import java.util.*;\n\npublic class Main {\n    public static void main(String[] args) {\n\n    }\n}\n",
          tailCode: "",
        },
      ],
    });
  }

  // 5. Questions (2 Coding + 4 MCQs)
  const teacher1 = teachers[0];
  const existingQuestions = await prisma.question.count();
  let createdQuestions: { id: string; marks: number }[] = [];

  if (existingQuestions === 0 && teacher1) {
    const q1 = await prisma.question.create({
      data: {
        type: QuestionType.CODING,
        title: "Two Sum",
        statement:
          "Given an integer $N$, an array of $N$ integers, and a target integer $T$, print the **0-based indices** of the two numbers such that they add up to $T$ (space-separated). Assume exactly one valid pair exists.",
        constraints: "$2 \\le N \\le 10^5$, $-10^9 \\le A_i, T \\le 10^9$",
        ioFormat: "Input: Line 1 has N and T. Line 2 has N space-separated integers.\nOutput: Two space-separated 0-based indices.",
        difficulty: Difficulty.Easy,
        topic: "Arrays & Hashing",
        tags: ["array", "hashmap"],
        marks: 25,
        timeLimitMs: 2000,
        memoryLimitMb: 256,
        functionName: "solve",
        createdByTeacherId: teacher1.id,
        referenceLanguage: "python",
        referenceSolution: `n, t = map(int, input().split())\narr = list(map(int, input().split()))\nseen = {}\nfor i, x in enumerate(arr):\n    if t - x in seen:\n        print(seen[t - x], i)\n        break\n    seen[x] = i`,
        testCases: {
          create: [
            { input: "4 9\n2 7 11 15", expectedOutput: "0 1", isSample: true, isHidden: false, weight: 1, explanation: "arr[0] + arr[1] = 2 + 7 = 9", position: 0 },
            { input: "3 6\n3 2 4", expectedOutput: "1 2", isSample: true, isHidden: false, weight: 1, explanation: "arr[1] + arr[2] = 2 + 4 = 6", position: 1 },
            { input: "2 6\n3 3", expectedOutput: "0 1", isSample: false, isHidden: true, weight: 2, position: 2 },
            { input: "5 0\n-3 4 3 90 1", expectedOutput: "0 2", isSample: false, isHidden: true, weight: 2, position: 3 },
            { input: "4 10\n1 5 5 9", expectedOutput: "1 2", isSample: false, isHidden: true, weight: 2, position: 4 },
          ],
        },
        codeTemplates: {
          create: [
            {
              scope: "QUESTION",
              language: "python",
              headCode: "",
              bodyCode: "n, t = map(int, input().split())\narr = list(map(int, input().split()))\n# Print the two indices\n",
              tailCode: "",
            },
            {
              scope: "QUESTION",
              language: "javascript",
              headCode: "const fs = require('fs');\nconst tokens = fs.readFileSync(0, 'utf8').trim().split(/\\s+/).map(Number);\n",
              bodyCode: "const n = tokens[0], t = tokens[1];\nconst arr = tokens.slice(2, 2 + n);\n// console.log(i, j);\n",
              tailCode: "",
            },
          ],
        },
      },
    });

    const q2 = await prisma.question.create({
      data: {
        type: QuestionType.CODING,
        title: "Balanced Parentheses",
        statement:
          "Given a string $S$ containing only `(`, `)`, `{`, `}`, `[`, `]`, print `YES` if the brackets are balanced, otherwise print `NO`.",
        constraints: "$1 \\le |S| \\le 10^5$",
        ioFormat: "Input: Single line string S.\nOutput: YES or NO.",
        difficulty: Difficulty.Medium,
        topic: "Stacks",
        tags: ["stack", "strings"],
        marks: 25,
        timeLimitMs: 2000,
        memoryLimitMb: 256,
        functionName: "isBalanced",
        createdByTeacherId: teacher1.id,
        referenceLanguage: "python",
        referenceSolution: `s = input().strip()\nst = []\npairs = {')':'(', '}':'{', ']':'['}\nok = True\nfor ch in s:\n    if ch in '({[':\n        st.append(ch)\n    elif not st or st[-1] != pairs.get(ch):\n        ok = False\n        break\n    else:\n        st.pop()\nprint('YES' if ok and not st else 'NO')`,
        testCases: {
          create: [
            { input: "{[()]}", expectedOutput: "YES", isSample: true, isHidden: false, weight: 1, explanation: "All brackets match in proper order.", position: 0 },
            { input: "{[(])}", expectedOutput: "NO", isSample: true, isHidden: false, weight: 1, explanation: "(] is mismatched.", position: 1 },
            { input: "((()))", expectedOutput: "YES", isSample: false, isHidden: true, weight: 2, position: 2 },
            { input: "([", expectedOutput: "NO", isSample: false, isHidden: true, weight: 2, position: 3 },
            { input: "]", expectedOutput: "NO", isSample: false, isHidden: true, weight: 2, position: 4 },
          ],
        },
      },
    });

    const mcqData = [
      {
        type: QuestionType.MCQ_SINGLE,
        title: "Time Complexity of Binary Search",
        statement: "What is the worst-case time complexity of binary search on a sorted array of $N$ elements?",
        difficulty: Difficulty.Easy,
        topic: "Searching",
        marks: 10,
        options: [
          { label: "O(1)", isCorrect: false },
          { label: "O(log N)", isCorrect: true },
          { label: "O(N)", isCorrect: false },
          { label: "O(N log N)", isCorrect: false },
        ],
      },
      {
        type: QuestionType.MCQ_SINGLE,
        title: "HTTP Status for Unauthorized",
        statement: "Which HTTP status code indicates that authentication is required and has failed or not been provided?",
        difficulty: Difficulty.Easy,
        topic: "Web & APIs",
        marks: 10,
        options: [
          { label: "400 Bad Request", isCorrect: false },
          { label: "401 Unauthorized", isCorrect: true },
          { label: "403 Forbidden", isCorrect: false },
          { label: "404 Not Found", isCorrect: false },
        ],
      },
      {
        type: QuestionType.MCQ_SINGLE,
        title: "PostgreSQL Index Structure",
        statement: "What is the default index type created by `CREATE INDEX` in PostgreSQL?",
        difficulty: Difficulty.Medium,
        topic: "Databases",
        marks: 15,
        options: [
          { label: "Hash", isCorrect: false },
          { label: "B-Tree", isCorrect: true },
          { label: "GIN", isCorrect: false },
          { label: "BRIN", isCorrect: false },
        ],
      },
      {
        type: QuestionType.MCQ_MULTI,
        title: "ACID Properties",
        statement: "Select all properties that belong to the **ACID** transaction model in relational databases.",
        difficulty: Difficulty.Medium,
        topic: "Databases",
        marks: 15,
        options: [
          { label: "Atomicity", isCorrect: true },
          { label: "Consistency", isCorrect: true },
          { label: "Availability", isCorrect: false },
          { label: "Isolation", isCorrect: true },
          { label: "Durability", isCorrect: true },
        ],
      },
    ];

    createdQuestions.push({ id: q1.id, marks: q1.marks }, { id: q2.id, marks: q2.marks });

    for (const m of mcqData) {
      const q = await prisma.question.create({
        data: {
          type: m.type,
          title: m.title,
          statement: m.statement,
          difficulty: m.difficulty,
          topic: m.topic,
          marks: m.marks,
          shuffleOptions: true,
          createdByTeacherId: teacher1.id,
          mcqOptions: {
            create: m.options.map((opt, idx) => ({
              label: opt.label,
              isCorrect: opt.isCorrect,
              position: idx,
            })),
          },
        },
      });
      createdQuestions.push({ id: q.id, marks: q.marks });
    }
  } else {
    const qs = await prisma.question.findMany({ take: 6, orderBy: { createdAt: "asc" } });
    createdQuestions = qs.map((q) => ({ id: q.id, marks: q.marks }));
  }

  // 6. Create 1 Live Exam + 1 Practice Exam
  const existingExam = await prisma.exam.count();
  if (existingExam === 0 && teacher1 && createdQuestions.length > 0) {
    const now = new Date();
    const start = new Date(now.getTime() - 30 * 60 * 1000);
    const end = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
    const totalMarks = createdQuestions.reduce((acc, q) => acc + q.marks, 0);

    const exam = await prisma.exam.create({
      data: {
        title: "Weekly Placement Drill #1",
        examType: "Placement Drill",
        instructions:
          "1. Keep your camera on and stay in fullscreen.\n2. Do not switch tabs or use copy/paste.\n3. Hidden test cases are evaluated on Submit.",
        startTime: start,
        endTime: end,
        durationMinutes: 90,
        status: ExamStatus.LIVE,
        isPractice: false,
        maxViolations: 5,
        passPercentage: 40,
        totalMarks,
        proctoringConfig: {
          requireFullscreen: true,
          requireCamera: true,
          detectTabSwitch: true,
          detectCopyPaste: true,
          snapshotIntervalSec: 45,
        },
        createdByTeacherId: teacher1.id,
        sections: {
          create: [
            { title: "Coding Section", position: 0 },
            { title: "MCQ Section", position: 1 },
          ],
        },
      },
      include: { sections: true },
    });

    const codingSec = exam.sections[0];
    const mcqSec = exam.sections[1];

    await prisma.examQuestion.createMany({
      data: createdQuestions.map((q, idx) => ({
        examId: exam.id,
        sectionId: idx < 2 ? codingSec?.id : mcqSec?.id,
        questionId: q.id,
        position: idx,
        marks: q.marks,
      })),
    });

    await prisma.examStudent.createMany({
      data: students.map((s, idx) => ({
        examId: exam.id,
        studentId: s.id,
        accessCode: `DRILL-${String(idx + 1).padStart(2, "0")}`,
      })),
    });

    // Practice exam
    const practiceExam = await prisma.exam.create({
      data: {
        title: "Practice Warmup (No Proctoring)",
        examType: "Mock Test",
        instructions: "Practice mode — no proctoring, unlimited retries.",
        startTime: start,
        endTime: end,
        durationMinutes: 60,
        status: ExamStatus.LIVE,
        isPractice: true,
        maxViolations: 99,
        passPercentage: 40,
        totalMarks: createdQuestions[0]?.marks ?? 25,
        createdByTeacherId: teacher1.id,
      },
    });

    if (createdQuestions[0]) {
      await prisma.examQuestion.create({
        data: {
          examId: practiceExam.id,
          questionId: createdQuestions[0].id,
          position: 0,
          marks: createdQuestions[0].marks,
        },
      });
    }

    await prisma.examStudent.createMany({
      data: students.map((s, idx) => ({
        examId: practiceExam.id,
        studentId: s.id,
        accessCode: `PRAC-${String(idx + 1).padStart(2, "0")}`,
      })),
    });
  }

  console.log("Seed complete!");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
