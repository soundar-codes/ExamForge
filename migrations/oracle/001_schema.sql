-- ExamForge Oracle Autonomous Database / Oracle Database Free DDL Schema
-- Compatible with Oracle 19c / 21c / 23ai Free

CREATE TABLE ef_users (
  id                   VARCHAR2(64) PRIMARY KEY,
  email                VARCHAR2(255) NOT NULL UNIQUE,
  full_name            VARCHAR2(255) NOT NULL,
  password_hash        VARCHAR2(255),
  role                 VARCHAR2(16) NOT NULL CHECK (role IN ('ADMIN', 'TEACHER', 'STUDENT')),
  is_active            NUMBER(1) DEFAULT 1 NOT NULL,
  must_change_password NUMBER(1) DEFAULT 0 NOT NULL,
  auth_provider        VARCHAR2(32) DEFAULT 'credentials' NOT NULL,
  active_session_id    VARCHAR2(128),
  created_at           TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL,
  updated_at           TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL,
  deleted_at           TIMESTAMP WITH TIME ZONE
);

CREATE TABLE ef_students (
  id            VARCHAR2(64) PRIMARY KEY,
  user_id       VARCHAR2(64) NOT NULL UNIQUE REFERENCES ef_users(id) ON DELETE CASCADE,
  roll_number   VARCHAR2(64) UNIQUE,
  department    VARCHAR2(64) DEFAULT 'CSE' NOT NULL,
  year_of_study NUMBER(2) DEFAULT 1 NOT NULL,
  section       VARCHAR2(32),
  batch         VARCHAR2(64),
  phone         VARCHAR2(32),
  created_at    TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE ef_teachers (
  id         VARCHAR2(64) PRIMARY KEY,
  user_id    VARCHAR2(64) NOT NULL UNIQUE REFERENCES ef_users(id) ON DELETE CASCADE,
  department VARCHAR2(64) DEFAULT 'CSE' NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE ef_rules_acceptances (
  id            VARCHAR2(64) PRIMARY KEY,
  student_id    VARCHAR2(64) NOT NULL REFERENCES ef_students(id) ON DELETE CASCADE,
  rules_version VARCHAR2(32) DEFAULT '1.0' NOT NULL,
  accepted_at   TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL,
  ip_address    VARCHAR2(64),
  CONSTRAINT uq_rules_student_ver UNIQUE (student_id, rules_version)
);

CREATE TABLE ef_questions (
  id                    VARCHAR2(64) PRIMARY KEY,
  type                  VARCHAR2(24) NOT NULL CHECK (type IN ('CODING', 'MCQ_SINGLE', 'MCQ_MULTI', 'SHORT_ANSWER', 'SQL')),
  title                 VARCHAR2(255) NOT NULL,
  statement             CLOB NOT NULL,
  difficulty            VARCHAR2(16) DEFAULT 'Medium' NOT NULL,
  subject               VARCHAR2(128) DEFAULT 'General' NOT NULL,
  topic                 VARCHAR2(128) DEFAULT 'General' NOT NULL,
  marks                 NUMBER(8,2) DEFAULT 10 NOT NULL,
  negative_marks        NUMBER(8,2) DEFAULT 0 NOT NULL,
  created_by_teacher_id VARCHAR2(64) NOT NULL REFERENCES ef_teachers(id),
  created_at            TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL,
  deleted_at            TIMESTAMP WITH TIME ZONE
);

CREATE TABLE ef_mcq_options (
  id          VARCHAR2(64) PRIMARY KEY,
  question_id VARCHAR2(64) NOT NULL REFERENCES ef_questions(id) ON DELETE CASCADE,
  label       CLOB NOT NULL,
  is_correct  NUMBER(1) DEFAULT 0 NOT NULL,
  position    NUMBER(6) DEFAULT 0 NOT NULL
);

CREATE TABLE ef_exams (
  id                    VARCHAR2(64) PRIMARY KEY,
  title                 VARCHAR2(255) NOT NULL,
  exam_type             VARCHAR2(64) DEFAULT 'Weekly Quiz' NOT NULL,
  exam_mode             VARCHAR2(24) DEFAULT 'MIXED' NOT NULL CHECK (exam_mode IN ('MCQ_ONLY', 'CODING_ONLY', 'MIXED')),
  start_time            TIMESTAMP WITH TIME ZONE NOT NULL,
  end_time              TIMESTAMP WITH TIME ZONE NOT NULL,
  duration_minutes      NUMBER(6) NOT NULL,
  status                VARCHAR2(24) DEFAULT 'DRAFT' NOT NULL,
  is_practice           NUMBER(1) DEFAULT 0 NOT NULL,
  negative_marking      NUMBER(1) DEFAULT 0 NOT NULL,
  max_violations        NUMBER(4) DEFAULT 5 NOT NULL,
  proctoring_config     CLOB DEFAULT '{}' NOT NULL,
  results_published     NUMBER(1) DEFAULT 0 NOT NULL,
  created_by_teacher_id VARCHAR2(64) NOT NULL REFERENCES ef_teachers(id),
  created_at            TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL,
  deleted_at            TIMESTAMP WITH TIME ZONE
);

CREATE TABLE ef_exam_questions (
  id          VARCHAR2(64) PRIMARY KEY,
  exam_id     VARCHAR2(64) NOT NULL REFERENCES ef_exams(id) ON DELETE CASCADE,
  question_id VARCHAR2(64) NOT NULL REFERENCES ef_questions(id) ON DELETE CASCADE,
  position    NUMBER(6) DEFAULT 0 NOT NULL,
  marks       NUMBER(8,2) DEFAULT 10 NOT NULL,
  CONSTRAINT uq_exam_question UNIQUE (exam_id, question_id)
);

CREATE TABLE ef_exam_students (
  id          VARCHAR2(64) PRIMARY KEY,
  exam_id     VARCHAR2(64) NOT NULL REFERENCES ef_exams(id) ON DELETE CASCADE,
  student_id  VARCHAR2(64) NOT NULL REFERENCES ef_students(id) ON DELETE CASCADE,
  access_code VARCHAR2(64) NOT NULL UNIQUE,
  CONSTRAINT uq_exam_student UNIQUE (exam_id, student_id)
);

CREATE TABLE ef_attempts (
  id                  VARCHAR2(64) PRIMARY KEY,
  exam_id             VARCHAR2(64) NOT NULL REFERENCES ef_exams(id) ON DELETE CASCADE,
  student_id          VARCHAR2(64) NOT NULL REFERENCES ef_students(id) ON DELETE CASCADE,
  attempt_number      NUMBER(4) DEFAULT 1 NOT NULL,
  status              VARCHAR2(32) DEFAULT 'IN_PROGRESS' NOT NULL,
  is_locked           NUMBER(1) DEFAULT 0 NOT NULL,
  security_state      VARCHAR2(32) DEFAULT 'ACTIVE' NOT NULL,
  violation_count     NUMBER(4) DEFAULT 0 NOT NULL,
  detected_face_count NUMBER(4) DEFAULT 1 NOT NULL,
  total_score         NUMBER(10,2) DEFAULT 0 NOT NULL,
  started_at          TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL,
  expires_at          TIMESTAMP WITH TIME ZONE NOT NULL,
  submitted_at        TIMESTAMP WITH TIME ZONE,
  CONSTRAINT uq_attempt_num UNIQUE (exam_id, student_id, attempt_number)
);

CREATE TABLE ef_answers (
  id          VARCHAR2(64) PRIMARY KEY,
  attempt_id  VARCHAR2(64) NOT NULL REFERENCES ef_attempts(id) ON DELETE CASCADE,
  question_id VARCHAR2(64) NOT NULL REFERENCES ef_questions(id) ON DELETE CASCADE,
  code        CLOB,
  language    VARCHAR2(32),
  score       NUMBER(8,2) DEFAULT 0 NOT NULL,
  max_score   NUMBER(8,2) DEFAULT 0 NOT NULL,
  is_correct  NUMBER(1) DEFAULT 0 NOT NULL,
  CONSTRAINT uq_attempt_question UNIQUE (attempt_id, question_id)
);

CREATE TABLE ef_code_submissions (
  id           VARCHAR2(64) PRIMARY KEY,
  attempt_id   VARCHAR2(64) NOT NULL REFERENCES ef_attempts(id) ON DELETE CASCADE,
  question_id  VARCHAR2(64) NOT NULL REFERENCES ef_questions(id) ON DELETE CASCADE,
  language     VARCHAR2(32) NOT NULL,
  code         CLOB NOT NULL,
  verdict      VARCHAR2(64) NOT NULL,
  passed_tests NUMBER(6) DEFAULT 0 NOT NULL,
  total_tests  NUMBER(6) DEFAULT 0 NOT NULL,
  score        NUMBER(8,2) DEFAULT 0 NOT NULL,
  submitted_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE ef_proctor_events (
  id                VARCHAR2(64) PRIMARY KEY,
  attempt_id        VARCHAR2(64) NOT NULL REFERENCES ef_attempts(id) ON DELETE CASCADE,
  event_type        VARCHAR2(64) NOT NULL,
  severity          VARCHAR2(16) NOT NULL,
  duration_ms       NUMBER(10),
  resolution_status VARCHAR2(24) DEFAULT 'OPEN' NOT NULL,
  occurred_at       TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE ef_audit_logs (
  id          VARCHAR2(64) PRIMARY KEY,
  actor_id    VARCHAR2(64) REFERENCES ef_users(id) ON DELETE SET NULL,
  action      VARCHAR2(128) NOT NULL,
  entity_type VARCHAR2(64) NOT NULL,
  entity_id   VARCHAR2(64),
  created_at  TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE INDEX idx_ef_attempts_exam ON ef_attempts(exam_id);
CREATE INDEX idx_ef_attempts_student ON ef_attempts(student_id);
CREATE INDEX idx_ef_proctor_attempt ON ef_proctor_events(attempt_id);
CREATE INDEX idx_ef_audit_actor ON ef_audit_logs(actor_id);
