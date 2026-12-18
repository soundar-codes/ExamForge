"use client";

import React from "react";
import Link from "next/link";
import { MotionConfig } from "framer-motion";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ThemeToggle } from "@/components/theme-toggle";
import { ExamForgeLogo } from "@/components/examforge-logo";
import { InteractiveAmbientBackground } from "@/components/motion-primitives";
import { FeedbackAndIssuePanel } from "@/components/feedback-issue-panel";

export default function FeedbackPage() {
  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-screen bg-background text-foreground flex flex-col">
        <InteractiveAmbientBackground />
        <header className="sticky top-0 z-30 border-b border-border bg-background/90 backdrop-blur-md">
          <div className="max-w-5xl mx-auto px-5 sm:px-8 h-14 flex items-center justify-between">
            <Link href="/login">
              <ExamForgeLogo size={28} subtitle="Feedback & Issue Center" />
            </Link>
            <div className="flex items-center gap-2">
              <ThemeToggle />
              <Button size="sm" variant="outline" asChild>
                <Link href="/login">
                  <ArrowLeft className="h-3.5 w-3.5 mr-1" />
                  Back
                </Link>
              </Button>
            </div>
          </div>
        </header>

        <main className="flex-1 max-w-5xl w-full mx-auto px-5 sm:px-8 py-10 space-y-6">
          <div className="space-y-1.5">
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">Feedback &amp; Issue Reporting</h1>
            <p className="text-sm text-muted-foreground">
              Share your ExamForge experience or privately report a bug, timer anomaly, or security concern.
            </p>
          </div>
          <FeedbackAndIssuePanel />
        </main>
      </div>
    </MotionConfig>
  );
}
