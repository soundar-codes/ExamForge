"use client";

import React from "react";
import Link from "next/link";
import { ShieldAlert } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

export default function ExamTerminatedPage() {
  return (
    <div className="max-w-lg mx-auto py-12">
      <Card className="border-destructive">
        <CardHeader className="text-center">
          <div className="mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-full bg-destructive/10 text-destructive">
            <ShieldAlert className="h-6 w-6" />
          </div>
          <CardTitle className="text-destructive">Exam Terminated</CardTitle>
          <CardDescription>
            Your exam attempt was automatically terminated because the maximum policy violation limit was reached.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4 text-center">
          <p className="text-sm text-muted-foreground">
            Your editor has been locked and your violation timeline has been recorded for instructor review.
            If you believe this was caused by a technical issue, contact your exam administrator.
          </p>
          <Button asChild variant="outline">
            <Link href="/student">Return to Student Portal</Link>
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
