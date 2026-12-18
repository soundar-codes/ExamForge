"use client";

import React, { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  Clock,
  Copy,
  Lock,
  Monitor,
  Send,
  ShieldCheck,
  UserCheck,
  Users,
} from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ThemeToggle } from "@/components/theme-toggle";

const RULES = [
  { icon: UserCheck, text: "Use only your authorized student account." },
  { icon: Monitor, text: "Do not switch tabs or leave the examination window." },
  { icon: Clock, text: "Follow the examination time limit." },
  { icon: Users, text: "Do not communicate with other students during the examination." },
  { icon: Copy, text: "Do not copy or share answers." },
  { icon: Camera, text: "Keep the camera enabled when required." },
  { icon: ShieldCheck, text: "Follow the permitted examination environment." },
  { icon: Lock, text: "Do not bypass examination security." },
  { icon: Send, text: "Submit answers before the deadline." },
  { icon: AlertCircle, text: "Report technical problems to the administrator." },
];

function RulesContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const nextUrl = searchParams.get("next") || "/student";

  const [loading, setLoading] = useState(true);
  const [alreadyAccepted, setAlreadyAccepted] = useState(false);
  const [rulesVersion, setRulesVersion] = useState("1.0");
  const [checked, setChecked] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    fetch("/api/student/rules")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d) {
          setRulesVersion(d.rulesVersion || "1.0");
          if (d.accepted) {
            setAlreadyAccepted(true);
            setChecked(true);
            if (searchParams.get("next")) {
              router.replace(nextUrl);
            }
          }
        }
      })
      .finally(() => setLoading(false));
  }, [nextUrl, router, searchParams]);

  async function handleAccept() {
    setError("");
    setSubmitting(true);
    try {
      const res = await fetch("/api/student/rules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accepted: true, rulesVersion }),
      });
      const d = await res.json();
      if (!res.ok) {
        setError(d.error || "Unable to save acceptance.");
        return;
      }
      router.push(nextUrl);
      router.refresh();
    } catch {
      setError("Network error while saving rules acceptance.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col">
      <header className="w-full max-w-4xl mx-auto px-4 pt-4 flex items-center justify-between">
        <div className="flex items-center gap-2 font-bold text-sm">
          <ShieldCheck className="h-5 w-5 text-primary" />
          <span>EXAMFORGE</span>
        </div>
        <ThemeToggle />
      </header>

      <main className="flex-1 max-w-4xl w-full mx-auto px-4 py-8">
        <Card className="shadow-md">
          <CardHeader>
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <CardTitle className="text-xl">Examination Rules &amp; Regulations</CardTitle>
              <Badge variant="outline">Version {rulesVersion}</Badge>
            </div>
            <CardDescription>
              Read and accept all examination integrity rules before entering any assessment.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            {loading ? (
              <div className="space-y-2">
                {Array.from({ length: 5 }).map((_, i) => (
                  <div key={i} className="h-10 rounded bg-muted animate-pulse" />
                ))}
              </div>
            ) : (
              <>
                <div className="grid md:grid-cols-2 gap-3">
                  {RULES.map((rule, idx) => {
                    const Icon = rule.icon;
                    return (
                      <div
                        key={idx}
                        className="flex items-start gap-3 rounded-lg border border-border bg-muted/20 p-3 text-sm"
                      >
                        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary text-xs font-bold">
                          {idx + 1}
                        </span>
                        <Icon className="h-4 w-4 text-primary shrink-0 mt-1" />
                        <span className="leading-snug">{rule.text}</span>
                      </div>
                    );
                  })}
                </div>

                {alreadyAccepted ? (
                  <div className="flex items-center gap-2 text-xs text-emerald-600 font-medium bg-emerald-500/10 border border-emerald-500/30 rounded p-3">
                    <CheckCircle2 className="h-4 w-4" />
                    You have already accepted Rules &amp; Regulations (v{rulesVersion}).
                  </div>
                ) : (
                  <label className="flex items-start gap-2.5 text-sm cursor-pointer border border-border rounded-lg p-3 bg-card">
                    <input
                      type="checkbox"
                      data-testid="rules-accept-checkbox"
                      checked={checked}
                      onChange={(e) => setChecked(e.target.checked)}
                      className="mt-1"
                    />
                    <span>
                      I have read, understood, and agree to follow all ExamForge Rules &amp; Regulations (Version {rulesVersion}).
                    </span>
                  </label>
                )}

                {error && <p className="text-xs text-destructive">{error}</p>}

                <div className="flex justify-end gap-2">
                  <Button variant="outline" onClick={() => router.push("/student")}>
                    Back to Dashboard
                  </Button>
                  <Button
                    data-testid="rules-continue-btn"
                    disabled={!checked || submitting}
                    onClick={alreadyAccepted ? () => router.push(nextUrl) : handleAccept}
                  >
                    {submitting ? "Saving..." : "Continue"}
                  </Button>
                </div>
              </>
            )}
          </CardContent>
        </Card>
      </main>
    </div>
  );
}

export default function RulesPage() {
  return (
    <Suspense fallback={<div className="p-8 text-sm text-muted-foreground">Loading rules...</div>}>
      <RulesContent />
    </Suspense>
  );
}
