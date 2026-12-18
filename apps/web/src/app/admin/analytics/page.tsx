"use client";

import React, { useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

export default function AdminAnalyticsPage() {
  const [msg, setMsg] = useState("");
  const [key, setKey] = useState(0);

  async function refresh() {
    setMsg("Running ETL & dashboard refresh...");
    const res = await fetch("/api/admin/analytics/refresh", { method: "POST" });
    if (res.ok) {
      setMsg("Refresh triggered! Reloading preview in 2s...");
      setTimeout(() => setKey((k) => k + 1), 2000);
    } else {
      setMsg("Failed to trigger refresh.");
    }
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle>Analytics Warehouse (DuckDB + dbt)</CardTitle>
            <CardDescription>Reads from read-only Postgres analytics views.</CardDescription>
          </div>
          <div className="flex gap-2">
            <Button onClick={refresh}>Refresh Analytics</Button>
            <Button variant="outline" asChild>
              <a href="/api/admin/analytics/refresh" target="_blank" rel="noreferrer">Open Full Dashboard</a>
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {msg && <p className="text-xs text-muted-foreground mb-3">{msg}</p>}
          <iframe
            key={key}
            src="/api/admin/analytics/refresh"
            className="w-full h-[500px] border border-border rounded bg-white"
            title="Analytics Dashboard"
          />
        </CardContent>
      </Card>
    </div>
  );
}
