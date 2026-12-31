"use client";

import React, { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { QuestionRenderer } from "@/components/question-renderer";
import { AnimatedVisualHint, type AnimatedHintConfig } from "@/components/animated-visual-hint";
import { Check, Clock, Copy, Cpu, Flag, Play } from "lucide-react";

export interface CodingQuestionSampleCase {
  id: string;
  input: string;
  expectedOutput: string;
  explanation?: string | null;
}

export interface CodingQuestionViewData {
  id?: string;
  title: string;
  type?: string;
  difficulty: string;
  topic?: string;
  marks?: number;
  timeLimitMs?: number;
  memoryLimitMb?: number;
  statement: string;
  contentBlocks?: unknown;
  diagramConfig?: unknown;
  hintConfig?: unknown;
  constraints?: string | null;
  ioFormat?: string | null;
  sqlSchema?: string | null;
  sqlSeedData?: string | null;
  sampleCases?: CodingQuestionSampleCase[];
  hiddenCases?: CodingQuestionSampleCase[];
}

function difficultyBadgeClass(diff: string): string {
  const d = diff.toLowerCase();
  if (d === "easy") return "border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400";
  if (d === "hard") return "border-rose-500/40 bg-rose-500/10 text-rose-600 dark:text-rose-400";
  return "border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400";
}

function formatSampleInputForDisplay(raw: string): string {
  const trimmed = (raw ?? "").trim();
  if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
    try {
      const obj = JSON.parse(trimmed);
      if (obj && typeof obj === "object" && !Array.isArray(obj)) {
        const entries = Object.entries(obj as Record<string, unknown>);
        if (entries.length > 0) {
          return entries.map(([k, v]) => `${k} = ${JSON.stringify(v)}`).join("\n");
        }
      }
    } catch {
      // preserve raw input
    }
  }
  return raw ?? "";
}

function NumberedCodeBlock({
  label,
  text,
  rawCopyText,
  disableCopy = false,
  actionSlot,
  testId,
}: {
  label: string;
  text: string;
  rawCopyText?: string;
  disableCopy?: boolean;
  actionSlot?: React.ReactNode;
  testId?: string;
}) {
  const [copied, setCopied] = useState(false);
  let normalized = (text ?? "").replace(/\r\n?/g, "\n");
  const trimmed = normalized.trim();
  if (!normalized.includes("\n") && normalized.includes("\\n") && !trimmed.startsWith("{") && !trimmed.startsWith("[")) {
    normalized = normalized.replace(/\\n/g, "\n");
  }
  const lines = normalized.length > 0 ? normalized.split("\n") : ["(empty)"];
  // Remove trailing empty line if input ends with \n so line numbers match actual data lines
  if (lines.length > 1 && lines[lines.length - 1] === "") {
    lines.pop();
  }

  return (
    <div className="rounded-lg border border-border bg-card overflow-hidden" data-testid={testId}>
      <div className="px-3 py-1.5 border-b border-border/70 bg-muted/40 flex items-center justify-between gap-2">
        <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">{label}</span>
        <div className="flex items-center gap-2.5">
          {actionSlot}
          {!disableCopy && (
            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(rawCopyText ?? normalized);
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              }}
              className="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground cursor-pointer"
              title={`Copy ${label}`}
            >
              {copied ? <Check className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3" />}
              <span>{copied ? "Copied" : "Copy"}</span>
            </button>
          )}
        </div>
      </div>
      <div className="max-h-56 overflow-y-auto overflow-x-auto bg-background/90 font-mono text-xs leading-6">
        <div className="min-w-max py-2">
          {lines.map((line, idx) => (
            <div key={idx} className="grid grid-cols-[2.75rem_1fr] hover:bg-muted/30">
              <span className="select-none text-right pr-3 pl-2 text-muted-foreground/60 border-r border-border/60 tabular-nums">
                {idx + 1}
              </span>
              <span className="pl-3 pr-4 whitespace-pre text-foreground">{line.length > 0 ? line : " "}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function CodingQuestionView({
  question,
  questionNumber,
  flaggedForReview,
  onToggleFlag,
  disableCopyPaste = false,
  onUseCustomInput,
}: {
  question: CodingQuestionViewData;
  questionNumber?: number;
  flaggedForReview?: boolean;
  onToggleFlag?: () => void;
  disableCopyPaste?: boolean;
  onUseCustomInput?: (input: string) => void;
}) {
  const sampleCases = question.sampleCases ?? [];
  const hiddenCases = question.hiddenCases ?? [];
  const isCodeOrSql = !question.type || question.type === "CODING" || question.type === "SQL";
  const [activeSampleIdx, setActiveSampleIdx] = useState(0);
  const [activeHiddenIdx, setActiveHiddenIdx] = useState(0);

  useEffect(() => {
    setActiveSampleIdx(0);
    setActiveHiddenIdx(0);
  }, [question.id]);

  const activeSample = sampleCases[Math.min(activeSampleIdx, Math.max(0, sampleCases.length - 1))];
  const activeHidden = hiddenCases[Math.min(activeHiddenIdx, Math.max(0, hiddenCases.length - 1))];

  return (
    <div className="space-y-5" data-testid="leetcode-question-view">
      {/* Header */}
      <div className="space-y-2.5 pb-3 border-b border-border">
        <div className="flex items-start justify-between gap-3">
          <h2 className="text-lg font-bold tracking-tight leading-snug">
            {questionNumber !== undefined ? `${questionNumber}. ` : ""}
            {question.title}
          </h2>
          {onToggleFlag && (
            <Button
              size="sm"
              variant={flaggedForReview ? "default" : "ghost"}
              onClick={onToggleFlag}
              title={flaggedForReview ? "Remove flag" : "Flag for review"}
              className="shrink-0"
            >
              <Flag className="h-3.5 w-3.5" />
            </Button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Badge variant="outline" className={difficultyBadgeClass(question.difficulty)}>
            {question.difficulty}
          </Badge>
          {question.topic && <Badge variant="secondary">{question.topic}</Badge>}
          {question.marks !== undefined && <Badge variant="outline">{question.marks} pts</Badge>}
          {isCodeOrSql && question.timeLimitMs && (
            <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground px-2 py-0.5 rounded-full bg-muted/50 border border-border/60">
              <Clock className="h-3 w-3" />
              {(question.timeLimitMs / 1000).toFixed(1)}s
            </span>
          )}
          {isCodeOrSql && question.memoryLimitMb && (
            <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground px-2 py-0.5 rounded-full bg-muted/50 border border-border/60">
              <Cpu className="h-3 w-3" />
              {question.memoryLimitMb} MB
            </span>
          )}
        </div>
      </div>

      {/* Problem Description, Input/Output Format, Constraints, SQL Schemas */}
      <QuestionRenderer question={question} />

      {/* Teacher-controlled Animated Visual Concept Hint (never leaks full solutions or hidden tests) */}
      {isCodeOrSql && (
        <AnimatedVisualHint
          title={question.title}
          statement={question.statement}
          topic={question.topic}
          sampleInput={sampleCases[0]?.input}
          hintConfig={(question.hintConfig && typeof question.hintConfig === "object"
            ? (question.hintConfig as AnimatedHintConfig)
            : null)}
        />
      )}

      {/* Sample Test Cases (LeetCode-style selectable tabs + numbered panels) */}
      {isCodeOrSql && sampleCases.length > 0 && activeSample && (
        <div className="space-y-3 pt-2" data-testid="sample-test-cases">
          <h4 className="font-bold text-xs uppercase tracking-wider text-foreground border-b border-border/60 pb-1.5">
            Sample Test Cases
          </h4>

          <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Sample Test Cases">
            {sampleCases.map((sc, i) => {
              const active = i === activeSampleIdx;
              return (
                <button
                  key={sc.id || i}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  data-testid={`sample-case-tab-${i + 1}`}
                  onClick={() => setActiveSampleIdx(i)}
                  className={`px-3 py-1.5 rounded-md text-xs font-medium border transition-colors cursor-pointer ${
                    active
                      ? "bg-primary text-primary-foreground border-primary shadow-xs"
                      : "bg-muted/40 text-muted-foreground border-border hover:text-foreground"
                  }`}
                >
                  Case {i + 1}
                </button>
              );
            })}
          </div>

          <div className="space-y-3" data-testid={`sample-example-${activeSampleIdx + 1}`}>
            <NumberedCodeBlock
              label="INPUT"
              text={formatSampleInputForDisplay(activeSample.input)}
              rawCopyText={activeSample.input}
              disableCopy={disableCopyPaste}
              testId="sample-case-input"
              actionSlot={
                onUseCustomInput && (
                  <button
                    type="button"
                    onClick={() => onUseCustomInput(activeSample.input)}
                    className="inline-flex items-center gap-1 text-[11px] text-primary hover:underline cursor-pointer"
                    title="Load into Custom Input"
                  >
                    <Play className="h-2.5 w-2.5" />
                    Try Input
                  </button>
                )
              }
            />

            <NumberedCodeBlock
              label="EXPECTED OUTPUT"
              text={activeSample.expectedOutput}
              disableCopy={disableCopyPaste}
              testId="sample-case-output"
            />

            {activeSample.explanation && (
              <div className="rounded-lg border border-border/70 bg-muted/25 px-3.5 py-2.5 text-xs space-y-1" data-testid="sample-case-explanation">
                <div className="font-semibold text-muted-foreground uppercase tracking-wider text-[11px]">Explanation</div>
                <div className="text-foreground/90 whitespace-pre-wrap leading-relaxed">{activeSample.explanation}</div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Hidden Test Cases (Teacher / Admin Preview Only) */}
      {isCodeOrSql && hiddenCases.length > 0 && activeHidden && (
        <div className="space-y-3 pt-2" data-testid="hidden-test-cases-preview">
          <h4 className="font-bold text-xs uppercase tracking-wider text-amber-600 dark:text-amber-400 border-b border-border/60 pb-1.5">
            Hidden Test Cases (Teacher / Admin Preview)
          </h4>

          <div className="flex flex-wrap gap-1.5">
            {hiddenCases.map((hc, i) => {
              const active = i === activeHiddenIdx;
              return (
                <button
                  key={hc.id || i}
                  type="button"
                  onClick={() => setActiveHiddenIdx(i)}
                  className={`px-3 py-1.5 rounded-md text-xs font-medium border transition-colors cursor-pointer ${
                    active
                      ? "bg-amber-600 text-white border-amber-600"
                      : "bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/30"
                  }`}
                >
                  Hidden {i + 1}
                </button>
              );
            })}
          </div>

          <div className="space-y-3">
            <NumberedCodeBlock label="INPUT" text={activeHidden.input} />
            <NumberedCodeBlock label="EXPECTED OUTPUT" text={activeHidden.expectedOutput} />
          </div>
        </div>
      )}
    </div>
  );
}
