"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { AuthAuroraBackground } from "@/components/auth-aurora-background";
import { AuthMotivationalBanner } from "@/components/auth-motivational-banner";
import { ExamForgeLogo } from "@/components/examforge-logo";
import { ThemeToggle } from "@/components/theme-toggle";

export default function ResetPasswordPage() {
  const router = useRouter();
  const [token, setToken] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("token") || "";
    setToken(t);
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    const res = await fetch("/api/auth/reset-password", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token, newPassword, confirmPassword }),
    });
    const d = await res.json();
    if (!res.ok) {
      setError(d.error || "Reset failed");
      return;
    }
    router.push("/login");
  }

  return (
    <div className="min-h-screen flex flex-col bg-background text-foreground relative isolate overflow-x-hidden">
      <AuthAuroraBackground />
      <header className="relative z-10 w-full max-w-6xl mx-auto px-4 sm:px-6 pt-5 flex items-center justify-between">
        <ExamForgeLogo size={32} subtitle="Password Recovery" />
        <ThemeToggle />
      </header>
      <main className="relative z-10 flex-1 flex flex-col items-center justify-center gap-4 p-4">
        <div className="w-full max-w-md">
          <AuthMotivationalBanner />
        </div>
        <div className="w-full max-w-md rounded-2xl p-[1px] bg-gradient-to-br from-indigo-500/45 via-violet-500/25 to-cyan-400/45 shadow-xl">
          <Card className="rounded-[15px] border-0 shadow-none bg-card/90 dark:bg-slate-950/80 backdrop-blur-md">
            <CardHeader><CardTitle>Reset Password</CardTitle></CardHeader>
            <CardContent>
              <form onSubmit={submit} className="space-y-4">
                <div><Label>New Password</Label><Input type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} required /></div>
                <div><Label>Confirm Password</Label><Input type="password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} required /></div>
                {error && <p className="text-sm text-destructive">{error}</p>}
                <Button type="submit" className="w-full">Reset Password</Button>
              </form>
            </CardContent>
          </Card>
        </div>
      </main>
    </div>
  );
}
