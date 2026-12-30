-- ExamForge 3.0 Additive Migration: LeetCode-Style Multilingual Coding Engine
-- Safe additive migration; preserves all existing records.

ALTER TABLE "questions"
  ADD COLUMN IF NOT EXISTS "execution_mode" TEXT NOT NULL DEFAULT 'STDIO',
  ADD COLUMN IF NOT EXISTS "schema_version" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS "harness_version" TEXT NOT NULL DEFAULT '1.0.0',
  ADD COLUMN IF NOT EXISTS "question_category" TEXT NOT NULL DEFAULT 'Algorithms',
  ADD COLUMN IF NOT EXISTS "data_structures" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN IF NOT EXISTS "parameters_json" JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS "return_type" TEXT NOT NULL DEFAULT 'int',
  ADD COLUMN IF NOT EXISTS "comparison_mode" TEXT NOT NULL DEFAULT 'EXACT',
  ADD COLUMN IF NOT EXISTS "diagram_config" JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS "custom_input_allowed" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "code_submissions"
  ADD COLUMN IF NOT EXISTS "question_schema_version" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS "harness_version" TEXT NOT NULL DEFAULT '1.0.0';
