"use client";

import React, { useState } from "react";
import Link from "next/link";
import { Bot, Send, AlertCircle } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

interface Msg {
  role: "user" | "assistant";
  content: string;
  links?: { label: string; href: string }[];
  configRequired?: boolean;
}

export default function AdminAssistantPage() {
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [messages, setMessages] = useState<Msg[]>([
    {
      role: "assistant",
      content: "Welcome to the Exam Platform Assistant (Admin). Ask about user management, student imports, exam reassignments, worker/Redis health, or audit logs.",
    },
  ]);

  async function ask(q?: string) {
    const text = (q ?? input).trim();
    if (!text || loading) return;
    setInput("");
    setMessages((p) => [...p, { role: "user", content: text }]);
    setLoading(true);
    try {
      const res = await fetch("/api/assistant/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: text, currentPath: "/admin/assistant" }),
      });
      const d = await res.json();
      setMessages((p) => [
        ...p,
        { role: "assistant", content: d.reply || d.error || "No response", links: d.links, configRequired: d.configRequired },
      ]);
    } finally {
      setLoading(false);
    }
  }

  return (
    <Card className="max-w-3xl mx-auto">
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><Bot className="h-5 w-5" /> Exam Platform Assistant (Admin)</CardTitle>
        <CardDescription>Context-aware administrative guidance grounded in platform documentation.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-3 max-h-[420px] overflow-y-auto pr-1">
          {messages.map((m, i) => (
            <div key={i} className={`rounded-lg p-3 text-sm whitespace-pre-wrap ${m.role === "user" ? "bg-primary text-primary-foreground ml-10" : "bg-muted mr-10"}`}>
              {m.configRequired && (
                <div className="flex items-center gap-1.5 text-amber-600 dark:text-amber-400 text-xs font-medium mb-1">
                  <AlertCircle className="h-3.5 w-3.5" /> AI Provider Not Configured — Grounded Platform Help
                </div>
              )}
              {m.content}
              {m.links && m.links.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-2">
                  {m.links.map((l) => (
                    <Link key={l.href} href={l.href} className="text-xs underline font-medium">{l.label}</Link>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
        <div className="flex flex-wrap gap-1.5">
          {["How do I manage students?", "How do I reassign an exam?", "How do I inspect worker status?", "How do I view audit logs?"].map((q) => (
            <Button key={q} size="sm" variant="outline" onClick={() => ask(q)}>{q}</Button>
          ))}
        </div>
        <form onSubmit={(e) => { e.preventDefault(); ask(); }} className="flex gap-2">
          <Input value={input} onChange={(e) => setInput(e.target.value)} placeholder="Ask an admin question..." />
          <Button type="submit" disabled={loading || !input.trim()}><Send className="h-4 w-4" /></Button>
        </form>
      </CardContent>
    </Card>
  );
}
