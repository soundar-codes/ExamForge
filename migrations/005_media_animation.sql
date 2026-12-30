-- ExamForge 3.0 Additive Migration: Animated Algorithm Visualization & Media Support
-- Safe additive migration; preserves all existing records.

ALTER TABLE "questions"
  ADD COLUMN IF NOT EXISTS "animation_config" JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE TABLE IF NOT EXISTS "question_media" (
  "id" TEXT NOT NULL,
  "question_id" TEXT NOT NULL,
  "file_name" TEXT NOT NULL,
  "mime_type" TEXT NOT NULL,
  "file_size_bytes" INTEGER NOT NULL,
  "storage_key" TEXT NOT NULL,
  "caption" TEXT NOT NULL DEFAULT '',
  "alt_text" TEXT NOT NULL DEFAULT '',
  "max_width_px" INTEGER NOT NULL DEFAULT 480,
  "display_order" INTEGER NOT NULL DEFAULT 0,
  "is_animated_gif" BOOLEAN NOT NULL DEFAULT false,
  "is_solution_revealing" BOOLEAN NOT NULL DEFAULT false,
  "staff_approved" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "question_media_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "question_media_question_id_fkey"
    FOREIGN KEY ("question_id") REFERENCES "questions"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "question_media_question_id_idx"
  ON "question_media" ("question_id");
