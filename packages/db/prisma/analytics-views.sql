CREATE SCHEMA IF NOT EXISTS analytics;

CREATE OR REPLACE VIEW analytics.students AS
SELECT
  s.id AS student_id,
  u.full_name,
  u.email,
  s.department,
  s.year_of_study,
  u.created_at AS registered_at
FROM students s
JOIN users u ON u.id = s.user_id
WHERE u.deleted_at IS NULL;

CREATE OR REPLACE VIEW analytics.questions AS
SELECT
  q.id AS question_id,
  q.title,
  CASE WHEN q.type = 'CODING' THEN 'coding' ELSE 'mcq' END AS question_type,
  q.topic,
  q.difficulty::text AS difficulty,
  q.marks,
  (SELECT count(*)::int FROM test_cases tc WHERE tc.question_id = q.id) AS test_case_count,
  q.time_limit_ms,
  q.created_by_teacher_id
FROM questions q
WHERE q.deleted_at IS NULL;

CREATE OR REPLACE VIEW analytics.exams AS
SELECT
  e.id AS exam_id,
  e.title,
  e.exam_type,
  e.start_time,
  e.duration_minutes,
  e.max_violations,
  e.pass_percentage,
  e.total_marks,
  e.created_by_teacher_id
FROM exams e
WHERE e.deleted_at IS NULL;

CREATE OR REPLACE VIEW analytics.exam_questions AS
SELECT
  eq.exam_id,
  eq.question_id,
  eq.position,
  eq.marks
FROM exam_questions eq;

CREATE OR REPLACE VIEW analytics.attempts AS
SELECT
  a.id AS attempt_id,
  a.exam_id,
  a.student_id,
  a.started_at,
  a.submitted_at,
  LOWER(a.status::text) AS status,
  a.total_score,
  a.precheck_latency_ms,
  a.precheck_download_mbps
FROM attempts a;

CREATE OR REPLACE VIEW analytics.question_responses AS
SELECT
  ans.attempt_id,
  ans.question_id,
  ans.position,
  CASE WHEN q.type = 'CODING' THEN 'coding' ELSE 'mcq' END AS response_type,
  ans.answered,
  COALESCE(ans.override_score, ans.score) AS score,
  ans.max_score,
  ans.is_correct,
  ans.time_spent_sec,
  ans.run_count,
  ans.flagged_for_review
FROM answers ans
JOIN questions q ON q.id = ans.question_id;

CREATE OR REPLACE VIEW analytics.code_submissions AS
SELECT
  cs.id AS submission_id,
  cs.attempt_id,
  cs.question_id,
  cs.language,
  cs.verdict,
  cs.passed_tests,
  cs.total_tests,
  cs.score,
  cs.runtime_ms,
  cs.memory_mb,
  cs.submission_seq,
  cs.submitted_at
FROM code_submissions cs;

CREATE OR REPLACE VIEW analytics.proctor_events AS
SELECT
  pe.id AS event_id,
  pe.attempt_id,
  pe.event_type,
  pe.severity,
  pe.occurred_at
FROM proctor_events pe;
