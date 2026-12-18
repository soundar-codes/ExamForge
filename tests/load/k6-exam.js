import http from "k6/http";
import { check, sleep } from "k6";

export const options = {
  scenarios: {
    students_100: {
      executor: "ramping-vus",
      startVUs: 0,
      stages: [
        { duration: "15s", target: 100 },
        { duration: "30s", target: 100 },
        { duration: "15s", target: 0 },
      ],
    },
  },
  thresholds: {
    http_req_duration: ["p(95)<300"],
  },
};

const BASE = __ENV.BASE_URL || "http://localhost:3000";

export default function () {
  const idx = ((__VU - 1) % 20) + 1;
  const loginRes = http.post(
    `${BASE}/api/auth/login`,
    JSON.stringify({ email: `student${idx}@exam.local`, password: "Student@123" }),
    { headers: { "Content-Type": "application/json" } }
  );
  check(loginRes, { "login 200": (r) => r.status === 200 });

  const examsRes = http.get(`${BASE}/api/student/exams`);
  check(examsRes, { "exams 200": (r) => r.status === 200 });
  const enrollments = examsRes.json("enrollments") || [];
  const live = enrollments.find((e) => !e.exam.isPractice);
  if (!live) return;

  const startRes = http.post(`${BASE}/api/student/exams/${live.exam.id}/start`, "{}", {
    headers: { "Content-Type": "application/json" },
  });
  check(startRes, { "start 200 or 409": (r) => r.status === 200 || r.status === 409 });

  if (startRes.status === 200) {
    const attemptId = startRes.json("attempt.id");
    const qId = startRes.json("questions.0.id");
    if (attemptId && qId) {
      const saveRes = http.post(
        `${BASE}/api/student/attempts/${attemptId}/autosave`,
        JSON.stringify({ questionId: qId, code: "print(1)", language: "python", visited: true }),
        { headers: { "Content-Type": "application/json" } }
      );
      check(saveRes, { "autosave 200": (r) => r.status === 200 });
    }
  }

  sleep(1);
}
