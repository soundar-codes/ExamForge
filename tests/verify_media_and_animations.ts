import assert from "node:assert/strict";
import { createRequire } from "node:module";
import {
  generateAlgorithmAnimation,
  type AnimationAlgorithmType,
} from "../apps/web/src/lib/coding-engine/animation-engine.ts";
import {
  detectAnimatedGif,
  detectMagicMime,
  sanitizeSvg,
} from "../apps/web/src/lib/media-security.ts";

const require = createRequire(import.meta.url);
const bcrypt = require("../apps/web/node_modules/bcryptjs");
const { prisma, Role } = require("../packages/db/dist/index.js");

const BASE_URL = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

function testAnimationEngine() {
  const treeInput = '{"root":[3,9,20,null,null,15,7]}';
  const pre = generateAlgorithmAnimation({ algorithm: "tree_preorder" }, treeInput)!;
  assert.deepEqual(pre.steps.at(-1)!.outputSoFar, ["3", "9", "20", "15", "7"]);

  const ino = generateAlgorithmAnimation({ algorithm: "tree_inorder" }, treeInput)!;
  assert.deepEqual(ino.steps.at(-1)!.outputSoFar, ["9", "3", "15", "20", "7"]);

  const post = generateAlgorithmAnimation({ algorithm: "tree_postorder" }, treeInput)!;
  assert.deepEqual(post.steps.at(-1)!.outputSoFar, ["9", "15", "7", "20", "3"]);

  const lvl = generateAlgorithmAnimation({ algorithm: "tree_level_order" }, treeInput)!;
  assert.deepEqual(lvl.steps.at(-1)!.outputSoFar, ["3", "9", "20", "15", "7"]);

  const graphInput = '{"n":4,"edges":[[0,1],[0,2],[1,3]]}';
  const bfs = generateAlgorithmAnimation({ algorithm: "graph_bfs" }, graphInput)!;
  assert.deepEqual(bfs.steps.at(-1)!.outputSoFar, ["0", "1", "2", "3"]);

  const dfs = generateAlgorithmAnimation({ algorithm: "graph_dfs" }, graphInput)!;
  assert.deepEqual(dfs.steps.at(-1)!.outputSoFar, ["0", "1", "3", "2"]);

  const slowFast = generateAlgorithmAnimation({ algorithm: "list_slow_fast" }, '{"head":[1,2,3,4,5]}')!;
  assert.ok(slowFast.steps.length === 3);
  assert.equal(slowFast.steps[1].pointers[0].targetId, "l1");
  assert.equal(slowFast.steps[1].pointers[1].targetId, "l2");

  const rev = generateAlgorithmAnimation({ algorithm: "list_reversal" }, '{"head":[1,2,3]}')!;
  assert.equal(rev.steps.at(-1)!.afterSummary, "3 -> 2 -> 1");

  const allAlgs: AnimationAlgorithmType[] = [
    "tree_preorder", "tree_inorder", "tree_postorder", "tree_level_order",
    "graph_bfs", "graph_dfs", "graph_edges",
    "list_traversal", "list_reversal", "list_slow_fast", "list_insert_delete",
    "array_swap", "array_sort", "binary_search", "sliding_window",
    "stack_ops", "queue_ops", "heap_ops", "trie_traversal", "matrix_traversal", "dp_transitions",
  ];
  for (const alg of allAlgs) {
    const out = generateAlgorithmAnimation({ algorithm: alg });
    assert.ok(out && out.steps.length >= 1, `Algorithm ${alg} must generate >= 1 step`);
  }
  console.log("PASS: All 21 algorithm animation generators verified.");
}

function testMediaSecurity() {
  // Minimal valid 2-frame animated GIF89a bytes
  const gifBuf = Buffer.from([
    0x47, 0x49, 0x46, 0x38, 0x39, 0x61, // GIF89a
    0x01, 0x00, 0x01, 0x00, 0x80, 0x00, 0x00,
    0x00, 0x00, 0x00, 0xff, 0xff, 0xff,
    0x21, 0xf9, 0x04, 0x00, 0x0a, 0x00, 0x00, 0x00, // GCE 1
    0x2c, 0x00, 0x00, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0x02, 0x02, 0x44, 0x01, 0x00,
    0x21, 0xf9, 0x04, 0x00, 0x0a, 0x00, 0x00, 0x00, // GCE 2
    0x2c, 0x00, 0x00, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0x02, 0x02, 0x44, 0x01, 0x00,
    0x3b,
  ]);
  assert.equal(detectMagicMime(gifBuf, "image/gif"), "image/gif");
  assert.equal(detectAnimatedGif(gifBuf), true);

  const badSvg = sanitizeSvg('<svg><script>alert(1)</script></svg>');
  assert.equal(badSvg.ok, false);

  const dirtySvg = sanitizeSvg('<svg onload="alert(1)"><circle cx="10" cy="10" r="5"/></svg>');
  assert.equal(dirtySvg.ok, true);
  if (dirtySvg.ok) {
    assert.ok(!dirtySvg.sanitized.includes("onload"));
  }
  console.log("PASS: Media magic-byte, animated GIF detection, and SVG sanitization verified.");
  return gifBuf;
}

async function testLiveMediaApi(gifBuf: Buffer) {
  const tag = `ef3-media-${Date.now()}`;
  const pass = "MediaTest#2026";
  const hash = await bcrypt.hash(pass, 6);
  let teacher, student, question, exam;

  try {
    teacher = await prisma.user.create({
      data: {
        email: `${tag}-t@kit.edu`,
        passwordHash: hash,
        fullName: "Media Teacher",
        role: Role.TEACHER,
        isActive: true,
        teacher: { create: { department: "CSE" } },
      },
      include: { teacher: true },
    });
    student = await prisma.user.create({
      data: {
        email: `${tag}-s@kit.edu`,
        passwordHash: hash,
        fullName: "Media Student",
        role: Role.STUDENT,
        isActive: true,
        student: {
          create: {
            rollNumber: `${tag}-R1`,
            department: "CSE",
            yearOfStudy: 3,
            section: "A",
            rulesAcceptances: { create: { rulesVersion: "1.0" } },
          },
        },
      },
      include: { student: true },
    });
    question = await prisma.question.create({
      data: {
        title: `${tag} Tree Traversal`,
        type: "CODING",
        difficulty: "Easy",
        subject: "DSA",
        topic: "Trees",
        statement: "Traverse tree",
        marks: 10,
        createdBy: { connect: { id: teacher.teacher.id } },
        testCases: { create: [{ input: '{"root":[1,2,3]}', expectedOutput: "[1,2,3]", isSample: true, isHidden: false, position: 0 }] },
      },
    });
    const now = new Date();
    exam = await prisma.exam.create({
      data: {
        title: `${tag} Live Exam`,
        examType: "CODING_ONLY",
        durationMinutes: 60,
        totalMarks: 10,
        status: "LIVE",
        isPractice: false,
        startTime: new Date(now.getTime() - 60_000),
        endTime: new Date(now.getTime() + 3_600_000),
        createdBy: { connect: { id: teacher.teacher.id } },
        examQuestions: { create: [{ questionId: question.id, position: 0, marks: 10 }] },
        examStudents: { create: [{ studentId: student.student.id, accessCode: `${tag}-AC` }] },
      },
    });

    const login = async (email: string) => {
      const r = await fetch(`${BASE_URL}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-forwarded-for": "127.0.0.77" },
        body: JSON.stringify({ email, password: pass }),
      });
      assert.equal(r.status, 200);
      return r.headers.get("set-cookie") || "";
    };

    const tCookie = await login(teacher.email);
    const sCookie = await login(student.email);

    // Upload animated GIF (public sample)
    const fd1 = new FormData();
    fd1.append("file", new Blob([new Uint8Array(gifBuf)], { type: "image/gif" }), "tree.gif");
    fd1.append("caption", "Tree Preorder GIF");
    fd1.append("isSolutionRevealing", "false");
    fd1.append("staffApproved", "true");
    const up1 = await fetch(`${BASE_URL}/api/teacher/questions/${question.id}/media`, {
      method: "POST",
      headers: { cookie: tCookie },
      body: fd1,
    });
    assert.equal(up1.status, 200);
    const up1Json = await up1.json();
    assert.equal(up1Json.media.isAnimatedGif, true);

    // Student can fetch approved non-revealing animated GIF byte-for-byte
    const getGif = await fetch(`${BASE_URL}${up1Json.media.url}`, { headers: { cookie: sCookie } });
    assert.equal(getGif.status, 200);
    assert.equal(getGif.headers.get("content-type"), "image/gif");
    const returnedBuf = Buffer.from(await getGif.arrayBuffer());
    assert.equal(Buffer.compare(returnedBuf, gifBuf), 0, "Animated GIF bytes must be preserved identically");

    // Upload solution-revealing GIF -> must be blocked for students in official non-practice exam
    const fd2 = new FormData();
    fd2.append("file", new Blob([new Uint8Array(gifBuf)], { type: "image/gif" }), "solution.gif");
    fd2.append("isSolutionRevealing", "true");
    fd2.append("staffApproved", "true");
    const up2 = await fetch(`${BASE_URL}/api/teacher/questions/${question.id}/media`, {
      method: "POST",
      headers: { cookie: tCookie },
      body: fd2,
    });
    const up2Json = await up2.json();
    const blockedRes = await fetch(`${BASE_URL}${up2Json.media.url}`, { headers: { cookie: sCookie } });
    assert.equal(blockedRes.status, 403, "Solution-revealing media must be blocked in official exams");

    console.log("PASS: Live media API, GIF preservation, and official-exam fairness verified.");
  } finally {
    if (exam) await prisma.exam.deleteMany({ where: { id: exam.id } }).catch(() => {});
    if (question) await prisma.question.deleteMany({ where: { id: question.id } }).catch(() => {});
    if (student) await prisma.user.deleteMany({ where: { id: student.id } }).catch(() => {});
    if (teacher) await prisma.user.deleteMany({ where: { id: teacher.id } }).catch(() => {});
    await prisma.$disconnect();
  }
}

async function main() {
  testAnimationEngine();
  const gifBuf = testMediaSecurity();
  await testLiveMediaApi(gifBuf);
}

main().catch((err) => {
  console.error("MEDIA/ANIMATION TEST FAILED:", err);
  process.exit(1);
});
