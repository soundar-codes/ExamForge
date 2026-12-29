import { Loader2 } from "lucide-react";

export default function LoadingExam() {
  return (
    <div role="status" className="fixed inset-0 z-40 bg-background text-foreground flex items-center justify-center p-6">
      <div className="text-center space-y-3">
        <Loader2 className="h-8 w-8 mx-auto animate-spin text-primary" />
        <h2 className="text-lg font-semibold">Opening examination…</h2>
        <p className="text-sm text-muted-foreground">Please wait while the exam interface loads.</p>
      </div>
    </div>
  );
}
