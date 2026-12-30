-- ExamForge 3.0 Additive Migration: Intelligent Animated Hint System
-- Safe additive migration; preserves all existing records.

ALTER TABLE "questions"
  ADD COLUMN IF NOT EXISTS "hint_config" JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE "exams"
  ADD COLUMN IF NOT EXISTS "allow_hint_level_1" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS "allow_hint_level_2" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS "allow_hint_level_3" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS "hint_usage_logs" (
  "id" TEXT NOT NULL,
  "attempt_id" TEXT NOT NULL,
  "question_id" TEXT NOT NULL,
  "student_id" TEXT NOT NULL,
  "hint_level" INTEGER NOT NULL,
  "opened_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "hint_usage_logs_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "hint_usage_logs_attempt_id_question_id_hint_level_key" UNIQUE ("attempt_id", "question_id", "hint_level"),
  CONSTRAINT "hint_usage_logs_question_id_fkey"
    FOREIGN KEY ("question_id") REFERENCES "questions"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "hint_usage_logs_attempt_id_idx"
  ON "hint_usage_logs" ("attempt_id");

CREATE INDEX IF NOT EXISTS "hint_usage_logs_student_id_idx"
  ON "hint_usage_logs" ("student_id");
