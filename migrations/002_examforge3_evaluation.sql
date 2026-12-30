-- ExamForge 3.0 Additive Production Migration
-- Safe to run on Neon PostgreSQL without dropping or resetting any existing data.
-- Rollback instructions:
--   DROP TABLE IF EXISTS "staff_grade_overrides";
--   DROP TABLE IF EXISTS "ai_evaluations";
--   DROP TABLE IF EXISTS "evaluation_jobs";
--   DROP TABLE IF EXISTS "grading_rubrics";
--   DROP TYPE IF EXISTS "EvaluationJobStatus";
--   ALTER TABLE "code_submissions" DROP COLUMN IF EXISTS "idempotency_key";

DO $$ BEGIN
  CREATE TYPE "EvaluationJobStatus" AS ENUM (
    'PENDING',
    'PROCESSING',
    'COMPLETED',
    'RETRY_PENDING',
    'QUOTA_PAUSED',
    'FAILED',
    'REVIEW_REQUIRED',
    'APPROVED'
  );
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE "code_submissions"
  ADD COLUMN IF NOT EXISTS "idempotency_key" TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS "code_submissions_idempotency_key_key"
  ON "code_submissions" ("idempotency_key")
  WHERE "idempotency_key" IS NOT NULL;

CREATE TABLE IF NOT EXISTS "grading_rubrics" (
  "id" TEXT NOT NULL,
  "question_id" TEXT NOT NULL,
  "max_marks" INTEGER NOT NULL DEFAULT 10,
  "criteria" JSONB NOT NULL,
  "reference_notes" TEXT NOT NULL DEFAULT '',
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "grading_rubrics_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "grading_rubrics_question_id_key" UNIQUE ("question_id"),
  CONSTRAINT "grading_rubrics_question_id_fkey"
    FOREIGN KEY ("question_id") REFERENCES "questions"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "evaluation_jobs" (
  "id" TEXT NOT NULL,
  "exam_id" TEXT NOT NULL,
  "attempt_id" TEXT NOT NULL,
  "question_id" TEXT NOT NULL,
  "submission_id" TEXT NOT NULL,
  "status" "EvaluationJobStatus" NOT NULL DEFAULT 'PENDING',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "max_attempts" INTEGER NOT NULL DEFAULT 5,
  "provider" TEXT NOT NULL DEFAULT 'deterministic_rubric',
  "last_error" TEXT,
  "locked_at" TIMESTAMP(3),
  "locked_by" TEXT,
  "next_retry_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "evaluation_jobs_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "evaluation_jobs_submission_id_key" UNIQUE ("submission_id"),
  CONSTRAINT "evaluation_jobs_attempt_id_fkey"
    FOREIGN KEY ("attempt_id") REFERENCES "attempts"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "evaluation_jobs_question_id_fkey"
    FOREIGN KEY ("question_id") REFERENCES "questions"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "evaluation_jobs_submission_id_fkey"
    FOREIGN KEY ("submission_id") REFERENCES "code_submissions"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "evaluation_jobs_exam_id_status_idx"
  ON "evaluation_jobs" ("exam_id", "status");

CREATE INDEX IF NOT EXISTS "evaluation_jobs_status_next_retry_at_idx"
  ON "evaluation_jobs" ("status", "next_retry_at");

CREATE TABLE IF NOT EXISTS "ai_evaluations" (
  "id" TEXT NOT NULL,
  "job_id" TEXT NOT NULL,
  "provider" TEXT NOT NULL,
  "model" TEXT NOT NULL,
  "total_score" DOUBLE PRECISION NOT NULL,
  "max_score" DOUBLE PRECISION NOT NULL,
  "breakdown" JSONB NOT NULL,
  "correctness_note" TEXT NOT NULL DEFAULT '',
  "efficiency_note" TEXT NOT NULL DEFAULT '',
  "style_note" TEXT NOT NULL DEFAULT '',
  "feedback" TEXT NOT NULL DEFAULT '',
  "confidence" DOUBLE PRECISION NOT NULL DEFAULT 0.8,
  "review_required" BOOLEAN NOT NULL DEFAULT false,
  "raw_response" JSONB,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ai_evaluations_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ai_evaluations_job_id_key" UNIQUE ("job_id"),
  CONSTRAINT "ai_evaluations_job_id_fkey"
    FOREIGN KEY ("job_id") REFERENCES "evaluation_jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "staff_grade_overrides" (
  "id" TEXT NOT NULL,
  "job_id" TEXT NOT NULL,
  "reviewer_id" TEXT NOT NULL,
  "previous_score" DOUBLE PRECISION NOT NULL,
  "final_score" DOUBLE PRECISION NOT NULL,
  "reason" TEXT NOT NULL,
  "approved" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "staff_grade_overrides_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "staff_grade_overrides_job_id_fkey"
    FOREIGN KEY ("job_id") REFERENCES "evaluation_jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "staff_grade_overrides_job_id_idx"
  ON "staff_grade_overrides" ("job_id");
