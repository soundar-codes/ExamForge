"use client";

import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";

export default function ExamError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main className="fixed inset-0 z-40 bg-background text-foreground flex items-center justify-center p-6">
      <section role="alert" className="bg-card border border-border rounded-xl p-6 w-full max-w-md text-center space-y-4">
        <AlertTriangle className="h-10 w-10 mx-auto text-destructive" />
        <h2 className="text-xl font-bold">Exam interface could not load</h2>
        <p className="text-sm text-muted-foreground">Retry to reconnect to your existing attempt. The exam timer is not reset. If this continues, contact your instructor.</p>
        <Button onClick={reset}>Retry / Resume exam</Button>
      </section>
    </main>
  );
}
