"use client";

import React, { useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion, MotionConfig } from "framer-motion";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { ThemeToggle } from "@/components/theme-toggle";
import { ExamForgeLogo } from "@/components/examforge-logo";
import { AuthAuroraBackground } from "@/components/auth-aurora-background";
import { AuthMotivationalBanner } from "@/components/auth-motivational-banner";
import {
  EF_EASE,
  EF_TIMING,
  FloatingField,
  cardReveal,
} from "@/components/motion-primitives";
import { KeyRound, CheckCircle2, ArrowLeft, Loader2, Mail, MessageSquare } from "lucide-react";

export default function ForgotPasswordPage() {
  const [identifier, setIdentifier] = useState("");
  const [reason, setReason] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setStatus(null);
    try {
      const res = await fetch("/api/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identifier: identifier.trim(), reason: reason.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Unable to submit request.");
      } else {
        setStatus(
          data.message ||
            "Your password reset request has been sent to the administrator for review."
        );
        setIdentifier("");
        setReason("");
      }
    } catch {
      setError("Network error while submitting request.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-screen flex flex-col bg-background text-foreground relative isolate overflow-x-hidden">
        <AuthAuroraBackground />

        <header className="relative z-10 w-full max-w-6xl mx-auto px-4 sm:px-6 pt-5 flex items-center justify-between">
          <ExamForgeLogo size={32} subtitle="Account Recovery" />
          <ThemeToggle />
        </header>

        <main className="relative z-10 flex-1 flex flex-col items-center justify-center gap-4 p-4">
          <div className="w-full max-w-md">
            <AuthMotivationalBanner />
          </div>
          <motion.div
            variants={cardReveal}
            initial="hidden"
            animate="visible"
            className="w-full max-w-md rounded-2xl p-[1px] bg-gradient-to-br from-indigo-500/45 via-violet-500/25 to-cyan-400/45 shadow-xl"
          >
            <Card className="rounded-[15px] border-0 shadow-none bg-card/90 dark:bg-slate-950/80 backdrop-blur-md">
              <CardHeader>
                <div className="flex items-center gap-2 text-primary mb-1">
                  <KeyRound className="h-4 w-4" />
                  <span className="text-xs font-semibold uppercase tracking-wider">Account Recovery</span>
                </div>
                <CardTitle>Forgot Password</CardTitle>
                <CardDescription>
                  Submit a password reset request to your ExamForge administrator using your institutional email or register number.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <form onSubmit={onSubmit} className="space-y-4">
                  <FloatingField
                    id="identifier"
                    type="text"
                    label="Email or Register Number"
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    icon={<Mail className="h-4 w-4" />}
                    required
                    disabled={loading}
                  />

                  <FloatingField
                    id="reason"
                    type="text"
                    label="Reason (optional)"
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    icon={<MessageSquare className="h-4 w-4" />}
                    maxLength={500}
                    disabled={loading}
                  />

                  <AnimatePresence mode="wait">
                    {error && (
                      <motion.div
                        key="fp-err"
                        initial={{ opacity: 0, y: -4 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -4 }}
                        transition={{ duration: EF_TIMING.interactive, ease: EF_EASE }}
                        className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
                      >
                        {error}
                      </motion.div>
                    )}

                    {status && (
                      <motion.div
                        key="fp-ok"
                        initial={{ opacity: 0, y: -4 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -4 }}
                        transition={{ duration: EF_TIMING.interactive, ease: EF_EASE }}
                        data-testid="forgot-password-success"
                        className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-2.5 text-xs text-emerald-700 dark:text-emerald-300 flex items-start gap-2"
                      >
                        <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
                        <span>{status}</span>
                      </motion.div>
                    )}
                  </AnimatePresence>

                  <motion.div whileHover={!loading ? { y: -1 } : undefined} whileTap={{ scale: 0.985 }}>
                    <Button type="submit" className="w-full h-11" disabled={loading || !identifier.trim()}>
                      {loading ? (
                        <>
                          <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                          Submitting Request...
                        </>
                      ) : (
                        "Request Password Reset"
                      )}
                    </Button>
                  </motion.div>
                </form>

                <div className="mt-4 pt-3 border-t border-border text-xs">
                  <Link href="/login" className="inline-flex items-center gap-1.5 text-primary hover:underline">
                    <ArrowLeft className="h-3.5 w-3.5" />
                    Back to Sign In
                  </Link>
                </div>
              </CardContent>
            </Card>
          </motion.div>
        </main>
      </div>
    </MotionConfig>
  );
}
