"use client";

import React, { useEffect, useMemo, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { CheckCircle2, Loader2, RefreshCw, ShieldCheck, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { createSessionQuoteDeck } from "@/lib/motivational-quotes";

export interface PrepStepStatus {
  id: string;
  label: string;
  done: boolean;
  optional?: boolean;
  detail?: string;
}

const HEADINGS = [
  "Your moment starts now.",
  "Get ready to give your best.",
  "Preparing your examination environment.",
];

export function ExamPrepScreen({
  steps,
  maxSeconds = 30,
  mandatoryReady,
  onEnterExam,
  onRetry,
  isNewAttempt,
}: {
  steps: PrepStepStatus[];
  maxSeconds?: number;
  mandatoryReady: boolean;
  onEnterExam: () => void;
  onRetry?: () => void;
  isNewAttempt: boolean;
}) {
  const quotes = useMemo(() => createSessionQuoteDeck(), []);
  const [quoteIdx, setQuoteIdx] = useState(0);
  const [elapsedSec, setElapsedSec] = useState(0);

  useEffect(() => {
    const qTimer = setInterval(() => {
      setQuoteIdx((i) => (i + 1) % quotes.length);
    }, 5500);
    return () => clearInterval(qTimer);
  }, [quotes.length]);

  useEffect(() => {
    const secTimer = setInterval(() => {
      setElapsedSec((s) => s + 1);
    }, 1000);
    return () => clearInterval(secTimer);
  }, []);

  const remainingPrep = Math.max(0, maxSeconds - elapsedSec);
  const timedOut = elapsedSec >= maxSeconds && !mandatoryReady;
  const radius = 38;
  const circumference = 2 * Math.PI * radius;
  const progressRatio = Math.min(1, elapsedSec / maxSeconds);
  const strokeDashoffset = circumference * (1 - progressRatio);
  const heading = HEADINGS[Math.min(HEADINGS.length - 1, Math.floor(elapsedSec / 6) % HEADINGS.length)];
  const pendingSteps = steps.filter((s) => !s.done && !s.optional).map((s) => s.label);

  return (
    <div
      data-testid="exam-prep-screen"
      className="fixed inset-0 z-50 overflow-y-auto bg-gradient-to-br from-background via-background to-primary/5 text-foreground flex items-center justify-center p-4 sm:p-6"
    >
      {/* Subtle ambient glow */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden" aria-hidden="true">
        <div className="absolute -top-24 -left-24 h-72 w-72 rounded-full bg-primary/10 blur-3xl motion-safe:animate-pulse" />
        <div className="absolute -bottom-24 -right-24 h-72 w-72 rounded-full bg-emerald-500/10 blur-3xl motion-safe:animate-pulse" />
      </div>

      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.35 }}
        className="relative w-full max-w-2xl rounded-2xl border border-border/80 bg-card/95 backdrop-blur-md shadow-2xl p-6 sm:p-8 space-y-6"
      >
        {/* Brand + Circular Prep Countdown */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-border/60 pb-5">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-2 rounded-full border border-primary/25 bg-primary/10 px-3 py-1 text-xs font-semibold text-primary">
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>ExamForge Secure Session</span>
            </div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight">{heading}</h1>
            <p className="text-xs text-muted-foreground">
              {isNewAttempt
                ? "Your official attempt timer has not started yet — it begins when you enter."
                : "Resuming your active examination session with saved answers."}
            </p>
          </div>

          <div className="relative h-24 w-24 shrink-0 self-center sm:self-auto flex items-center justify-center" aria-label={`Preparation window ${remainingPrep} seconds`}>
            <svg className="h-24 w-24 -rotate-90" viewBox="0 0 96 96">
              <circle
                cx="48"
                cy="48"
                r={radius}
                fill="none"
                stroke="currentColor"
                strokeWidth="5"
                className="text-muted/50"
              />
              <circle
                cx="48"
                cy="48"
                r={radius}
                fill="none"
                stroke="currentColor"
                strokeWidth="5"
                strokeLinecap="round"
                strokeDasharray={circumference}
                strokeDashoffset={strokeDashoffset}
                className="text-primary transition-all duration-700 ease-out"
              />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center">
              <span className="text-lg font-bold tabular-nums">{remainingPrep}s</span>
              <span className="text-[10px] uppercase tracking-wider text-muted-foreground">Prep</span>
            </div>
          </div>
        </div>

        {/* Dynamic Motivational Quote */}
        <div className="rounded-xl border border-border/70 bg-muted/35 p-4 min-h-[5.25rem] flex items-center gap-3">
          <Sparkles className="h-5 w-5 text-amber-500 shrink-0" />
          <div className="flex-1 overflow-hidden">
            <AnimatePresence mode="wait">
              <motion.p
                key={quoteIdx}
                data-testid="prep-motivational-quote"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.35 }}
                className="text-sm sm:text-base font-medium leading-relaxed text-foreground/95"
              >
                “{quotes[quoteIdx]}”
              </motion.p>
            </AnimatePresence>
          </div>
        </div>

        {/* Real Initialization Checklist (No fake percentages) */}
        <div className="space-y-2.5" data-testid="prep-checklist">
          {steps.map((step) => (
            <div
              key={step.id}
              className="flex items-center justify-between gap-3 rounded-lg border border-border/60 bg-background/60 px-3.5 py-2.5 text-xs sm:text-sm"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                {step.done ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-500 shrink-0 ef-pop-check" />
                ) : (
                  <Loader2 className="h-4 w-4 text-primary motion-safe:animate-spin shrink-0" />
                )}
                <span className={step.done ? "font-medium text-foreground" : "text-muted-foreground"}>
                  {step.label}
                </span>
              </div>
              <span className="text-[11px] text-muted-foreground shrink-0">
                {step.done ? "Ready" : step.detail || (step.optional ? "Warming…" : "Loading…")}
              </span>
            </div>
          ))}
        </div>

        {/* Recovery / Action Bar */}
        {timedOut ? (
          <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3.5 text-xs space-y-2.5">
            <div className="font-semibold text-amber-700 dark:text-amber-300">
              Preparation took longer than {maxSeconds}s ({pendingSteps.join(", ") || "connecting"}).
            </div>
            <div className="flex flex-wrap gap-2">
              {onRetry && (
                <Button size="sm" variant="outline" onClick={onRetry}>
                  <RefreshCw className="h-3.5 w-3.5 mr-1.5" /> Retry Initialization
                </Button>
              )}
              <Button size="sm" onClick={onEnterExam}>
                Enter Examination
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-3 pt-1">
            <span className="text-xs text-muted-foreground">
              {mandatoryReady ? "All mandatory components are ready." : "Initializing secure exam workspace…"}
            </span>
            <Button
              size="sm"
              data-testid="enter-exam-btn"
              disabled={!mandatoryReady}
              onClick={onEnterExam}
            >
              {mandatoryReady ? "Begin Examination" : "Preparing…"}
            </Button>
          </div>
        )}
      </motion.div>
    </div>
  );
}
