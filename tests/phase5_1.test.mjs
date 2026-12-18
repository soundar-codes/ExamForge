import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { PrismaClient } = require("../packages/db/node_modules/@prisma/client");

const BASE_URL = "http://localhost:3000";

async function login(email, password) {
  const res = await fetch(`${BASE_URL}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  return {
    status: res.status,
    data: await res.json().catch(() => ({})),
    cookie: res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; "),
  };
}

test("Phase 5.1: Roster CSV Import, First-Login Password Change, Forgot/Reset, Google OAuth Config & Admin Controls", async () => {
  const prisma = new PrismaClient();
  const admin = await login("admin@exam.local", "Admin@123");
  assert.equal(admin.status, 200);

  // 1. Incorrect password -> 401
  const badLogin = await login("admin@exam.local", "WrongPass999");
  assert.equal(badLogin.status, 401);

  // 2. Google OAuth without credentials redirects to configuration-required error
  const gRes = await fetch(`${BASE_URL}/api/auth/google`, { redirect: "manual" });
  assert.equal(gRes.status, 307);
  assert.ok(gRes.headers.get("location")?.includes("google_not_configured"));

  // 3. Last active admin protection (409)
  const adminUser = await prisma.user.findUnique({ where: { email: "admin@exam.local" } });
  const disableAdmin = await fetch(`${BASE_URL}/api/admin/users`, {
    method: "PATCH",
    headers: { Cookie: admin.cookie, "Content-Type": "application/json" },
    body: JSON.stringify({ id: adminUser.id, isActive: false }),
  });
  assert.equal(disableAdmin.status, 409);

  // 4. Platform health & audit logs
  const platRes = await fetch(`${BASE_URL}/api/admin/platform`, { headers: { Cookie: admin.cookie } });
  assert.equal(platRes.status, 200);
  const plat = await platRes.json();
  assert.equal(plat.health.dbOk, true);
  assert.equal(plat.health.redisOk, true);
  assert.ok(Array.isArray(plat.auditLogs));

  // 5. Idempotent CSV Roster Import with collision & invalid/duplicate handling
  const testEmails = ["alice.p51@exam.local", "alice.b.p51@exam.local"];
  await prisma.user.deleteMany({ where: { email: { in: testEmails } } });

  const csv = [
    "fullName,email,department,yearOfStudy,rollNumber",
    "Alice Johnson,alice.p51@exam.local,CSE,2,R5101",
    "Alice Brown,alice.b.p51@exam.local,CSE,2,R5102",
    "Alice Johnson,alice.p51@exam.local,CSE,2,R5101", // duplicate in CSV
    "Bad Email,not-an-email,CSE,1,R5103",
  ].join("\n");

  const imp1 = await fetch(`${BASE_URL}/api/admin/users/import`, {
    method: "POST",
    headers: { Cookie: admin.cookie, "Content-Type": "application/json" },
    body: JSON.stringify({ csv }),
  });
  assert.equal(imp1.status, 200);
  const d1 = await imp1.json();
  assert.equal(d1.summary.created, 2);
  assert.equal(d1.summary.duplicates.length, 1);
  assert.equal(d1.summary.invalidEmails.length, 1);
  assert.equal(d1.initialCredentials[0].tempPassword, "alice@cse");
  assert.equal(d1.initialCredentials[1].tempPassword, "alice2@cse");

  // Re-import is idempotent (0 created, 2 existing, passwords untouched)
  const imp2 = await fetch(`${BASE_URL}/api/admin/users/import`, {
    method: "POST",
    headers: { Cookie: admin.cookie, "Content-Type": "application/json" },
    body: JSON.stringify({ csv }),
  });
  const d2 = await imp2.json();
  assert.equal(d2.summary.created, 0);
  assert.equal(d2.summary.existing, 2);

  try {
    // 6. First-login mustChangePassword enforcement
    const sLogin = await login("alice.p51@exam.local", "alice@cse");
    assert.equal(sLogin.status, 200);
    assert.equal(sLogin.data.user.mustChangePassword, true);

    const studentPageBefore = await fetch(`${BASE_URL}/student`, {
      headers: { Cookie: sLogin.cookie },
      redirect: "manual",
    });
    assert.equal(studentPageBefore.status, 307);
    assert.ok(studentPageBefore.headers.get("location")?.includes("/change-password"));

    // Change password
    const cpRes = await fetch(`${BASE_URL}/api/auth/change-password`, {
      method: "POST",
      headers: { Cookie: sLogin.cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ newPassword: "NewStrong1@Password", confirmPassword: "NewStrong1@Password" }),
    });
    assert.equal(cpRes.status, 200);
    const newCookie = cpRes.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");

    const studentPageAfter = await fetch(`${BASE_URL}/student`, {
      headers: { Cookie: newCookie },
      redirect: "manual",
    });
    assert.equal(studentPageAfter.status, 200);

    // 7. Forgot + Reset Password flow
    const fpRes = await fetch(`${BASE_URL}/api/auth/forgot-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "alice.p51@exam.local" }),
    });
    assert.equal(fpRes.status, 200);
    const fpData = await fpRes.json();
    if (fpData.devResetUrl) {
      const token = fpData.devResetUrl.split("token=")[1];
      const rpRes = await fetch(`${BASE_URL}/api/auth/reset-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, newPassword: "ResetPass2@Strong", confirmPassword: "ResetPass2@Strong" }),
      });
      assert.equal(rpRes.status, 200);
      const reLogin = await login("alice.p51@exam.local", "ResetPass2@Strong");
      assert.equal(reLogin.status, 200);
    }

    // 8. Teacher analytics endpoint RBAC & real data
    const studAnalytics = await fetch(`${BASE_URL}/api/teacher/analytics`, { headers: { Cookie: newCookie } });
    assert.equal(studAnalytics.status, 403);

    const teacher = await login("teacher1@exam.local", "Teacher@123");
    const taRes = await fetch(`${BASE_URL}/api/teacher/analytics`, { headers: { Cookie: teacher.cookie } });
    assert.equal(taRes.status, 200);
    const ta = await taRes.json();
    assert.ok(ta.examOverview.totalExams >= 1);
    assert.ok(ta.questionAnalytics.totalQuestions >= 1);
  } finally {
    await prisma.user.deleteMany({ where: { email: { in: testEmails } } });
    await prisma.$disconnect();
  }
});
