-- ExamForge 3.0 Additive Migration: Hidden Test Case Based Post-Exam Evaluation
-- Safe additive migration; preserves all existing records.

ALTER TABLE "test_cases"
  ADD COLUMN IF NOT EXISTS "category" TEXT NOT NULL DEFAULT 'normal',
  ADD COLUMN IF NOT EXISTS "staff_approved" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "exams"
  ADD COLUMN IF NOT EXISTS "hidden_test_weight_pct" INTEGER NOT NULL DEFAULT 90,
  ADD COLUMN IF NOT EXISTS "ai_logic_weight_pct" INTEGER NOT NULL DEFAULT 10,
  ADD COLUMN IF NOT EXISTS "reveal_hidden_tests_to_students" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS "hidden_test_evaluations" (
  "id" TEXT NOT NULL,
  "evaluation_job_id" TEXT NOT NULL,
  "submission_id" TEXT NOT NULL,
  "test_case_id" TEXT NOT NULL,
  "expected_output" TEXT NOT NULL,
  "actual_or_predicted_output" TEXT NOT NULL DEFAULT '',
  "evaluation_method" TEXT NOT NULL DEFAULT 'AI_PREDICTED',
  "status" TEXT NOT NULL DEFAULT 'UNCERTAIN',
  "marks_awarded" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "max_marks" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "explanation" TEXT NOT NULL DEFAULT '',
  "staff_verified" BOOLEAN NOT NULL DEFAULT false,
  "staff_note" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "hidden_test_evaluations_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "hidden_test_evaluations_evaluation_job_id_test_case_id_key" UNIQUE ("evaluation_job_id", "test_case_id"),
  CONSTRAINT "hidden_test_evaluations_evaluation_job_id_fkey"
    FOREIGN KEY ("evaluation_job_id") REFERENCES "evaluation_jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "hidden_test_evaluations_test_case_id_fkey"
    FOREIGN KEY ("test_case_id") REFERENCES "test_cases"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "hidden_test_evaluations_submission_id_idx"
  ON "hidden_test_evaluations" ("submission_id");

CREATE INDEX IF NOT EXISTS "hidden_test_evaluations_test_case_id_idx"
  ON "hidden_test_evaluations" ("test_case_id");
