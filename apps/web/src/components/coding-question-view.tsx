"use client";

import React from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { QuestionRenderer } from "@/components/question-renderer";
import { Clock, Copy, Cpu, Flag, Play } from "lucide-react";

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

      {/* Sample Test Cases */}
      {isCodeOrSql && sampleCases.length > 0 && (
        <div className="space-y-3 pt-2" data-testid="sample-test-cases">
          <h4 className="font-bold text-xs uppercase tracking-wider text-foreground border-b border-border/60 pb-1.5">
            Sample Test Cases
          </h4>
          {sampleCases.map((sc, i) => (
            <div
              key={sc.id || i}
              data-testid={`sample-example-${i + 1}`}
              className="rounded-lg border border-border bg-muted/20 overflow-hidden"
            >
              <div className="px-3.5 py-2 border-b border-border/60 bg-muted/40 flex items-center justify-between">
                <span className="text-xs font-semibold">Test Case {i + 1}</span>
                <div className="flex items-center gap-2">
                  {onUseCustomInput && (
                    <button
                      type="button"
                      onClick={() => onUseCustomInput(sc.input)}
                      className="inline-flex items-center gap-1 text-[11px] text-primary hover:underline cursor-pointer"
                      title="Load into Custom Input"
                    >
                      <Play className="h-2.5 w-2.5" />
                      Try Input
                    </button>
                  )}
                  {!disableCopyPaste && (
                    <button
                      type="button"
                      onClick={() => navigator.clipboard?.writeText(sc.input)}
                      className="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground cursor-pointer"
                      title="Copy Input"
                    >
                      <Copy className="h-3 w-3" />
                    </button>
                  )}
                </div>
              </div>
              <div className="p-3.5 space-y-3 text-xs">
                <div className="space-y-1">
                  <div className="font-semibold text-muted-foreground">Input:</div>
                  <pre className="font-mono bg-background/80 p-2.5 rounded-md border border-border/70 overflow-x-auto whitespace-pre leading-relaxed">
                    {sc.input || "(empty)"}
                  </pre>
                </div>
                <div className="space-y-1">
                  <div className="font-semibold text-muted-foreground">Expected Output:</div>
                  <pre className="font-mono bg-background/80 p-2.5 rounded-md border border-border/70 overflow-x-auto whitespace-pre leading-relaxed">
                    {sc.expectedOutput || "(empty)"}
                  </pre>
                </div>
                {sc.explanation && (
                  <div className="pt-0.5">
                    <span className="font-semibold text-muted-foreground">Explanation: </span>
                    <span className="text-foreground/90 whitespace-pre-wrap">{sc.explanation}</span>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Hidden Test Cases (Teacher/Admin Preview Only) */}
      {isCodeOrSql && hiddenCases.length > 0 && (
        <div className="space-y-3 pt-2" data-testid="hidden-test-cases-preview">
          <h4 className="font-bold text-xs uppercase tracking-wider text-amber-600 dark:text-amber-400 border-b border-border/60 pb-1.5">
            Hidden Test Cases (Teacher / Admin Preview)
          </h4>
          {hiddenCases.map((hc, i) => (
            <div
              key={hc.id || i}
              className="rounded-lg border border-amber-500/30 bg-amber-500/5 overflow-hidden"
            >
              <div className="px-3.5 py-2 border-b border-amber-500/20 bg-amber-500/10 text-xs font-semibold">
                Hidden Test Case {i + 1}
              </div>
              <div className="p-3.5 space-y-3 text-xs">
                <div className="space-y-1">
                  <div className="font-semibold text-muted-foreground">Input:</div>
                  <pre className="font-mono bg-background/80 p-2.5 rounded-md border border-border/70 overflow-x-auto whitespace-pre leading-relaxed">
                    {hc.input || "(empty)"}
                  </pre>
                </div>
                <div className="space-y-1">
                  <div className="font-semibold text-muted-foreground">Expected Output:</div>
                  <pre className="font-mono bg-background/80 p-2.5 rounded-md border border-border/70 overflow-x-auto whitespace-pre leading-relaxed">
                    {hc.expectedOutput || "(empty)"}
                  </pre>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
