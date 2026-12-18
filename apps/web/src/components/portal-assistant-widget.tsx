"use client";

import React, { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bot, Send, X, Sparkles, AlertCircle, ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";

interface ChatMsg {
  role: "user" | "assistant";
  content: string;
  links?: { label: string; href: string }[];
  configRequired?: boolean;
}

export function PortalAssistantWidget({ role }: { role: string }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [messages, setMessages] = useState<ChatMsg[]>([
    {
      role: "assistant",
      content: `Hello! I am the Exam Platform Assistant (${role} context). Ask me how to use Question Bank, ZIP Test Import, Coding Platform Import, Exam Scheduling, Reassignments, Proctoring, or Platform Health.`,
    },
  ]);

  if (role !== "TEACHER" && role !== "ADMIN") return null;

  async function sendQuestion(qText?: string) {
    const text = (qText ?? input).trim();
    if (!text || loading) return;
    setInput("");
    setMessages((prev) => [...prev, { role: "user", content: text }]);
    setLoading(true);
    try {
      const res = await fetch("/api/assistant/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: text,
          currentPath: pathname,
          history: messages.slice(-6).map((m) => ({ role: m.role, content: m.content })),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMessages((prev) => [
          ...prev,
          { role: "assistant", content: data.error || "Unable to reach assistant." },
        ]);
        return;
      }
      setMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          content: data.reply,
          links: data.links,
          configRequired: Boolean(data.configRequired),
        },
      ]);
    } catch {
      setMessages((prev) => [
        ...prev,
        { role: "assistant", content: "Network error while contacting Exam Platform Assistant." },
      ]);
    } finally {
      setLoading(false);
    }
  }

  const quickPrompts =
    role === "ADMIN"
      ? ["How do I reassign an exam?", "How do I manage students?", "How do I inspect worker status?"]
      : ["How do I upload a ZIP file?", "How do I add hidden test cases?", "How do I schedule an exam?"];

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        data-testid="assistant-fab"
        aria-label="Open Exam Platform Assistant"
        className="fixed bottom-5 right-5 z-40 inline-flex items-center gap-2 rounded-full bg-primary text-primary-foreground px-4 py-2.5 text-sm font-medium shadow-lg hover:opacity-90 transition-opacity"
      >
        <Bot className="h-4 w-4" />
        <span className="hidden sm:inline">Exam Platform Assistant</span>
      </button>

      {open && (
        <div
          data-testid="assistant-drawer"
          className="fixed bottom-16 right-5 z-50 w-[360px] max-w-[calc(100vw-2rem)] rounded-xl border border-border bg-card text-card-foreground shadow-2xl flex flex-col max-h-[540px]"
        >
          <div className="flex items-center justify-between px-4 py-3 border-b border-border">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-primary" />
              <span className="font-semibold text-sm">Exam Platform Assistant</span>
              <Badge variant="outline" className="text-[10px]">{role}</Badge>
            </div>
            <div className="flex items-center gap-1">
              <Link
                href={role === "ADMIN" ? "/admin/assistant" : "/teacher/assistant"}
                className="text-xs text-muted-foreground hover:text-foreground px-1.5 py-0.5 rounded"
                title="Open full assistant page"
              >
                <ExternalLink className="h-3.5 w-3.5" />
              </Link>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="text-muted-foreground hover:text-foreground p-1 rounded"
                aria-label="Close assistant"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-3 space-y-3 text-xs">
            {messages.map((m, i) => (
              <div
                key={i}
                className={`rounded-lg p-2.5 whitespace-pre-wrap leading-relaxed ${
                  m.role === "user"
                    ? "bg-primary text-primary-foreground ml-6"
                    : "bg-muted text-foreground mr-4"
                }`}
              >
                {m.configRequired && (
                  <div className="flex items-center gap-1.5 text-amber-600 dark:text-amber-400 font-medium mb-1">
                    <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                    <span>AI Provider Not Configured — Grounded Platform Help</span>
                  </div>
                )}
                {m.content}
                {m.links && m.links.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {m.links.map((lnk) => (
                      <Link
                        key={lnk.href}
                        href={lnk.href}
                        className="inline-flex items-center gap-1 rounded bg-background border border-border px-2 py-0.5 text-[11px] font-medium hover:bg-accent"
                      >
                        {lnk.label}
                      </Link>
                    ))}
                  </div>
                )}
              </div>
            ))}
            {loading && (
              <div className="bg-muted text-muted-foreground rounded-lg p-2.5 mr-4">
                Thinking...
              </div>
            )}
          </div>

          <div className="px-3 pb-2 flex flex-wrap gap-1">
            {quickPrompts.map((qp) => (
              <button
                key={qp}
                type="button"
                onClick={() => sendQuestion(qp)}
                className="text-[11px] rounded-full border border-border bg-background px-2 py-0.5 text-muted-foreground hover:text-foreground hover:bg-accent transition-colors"
              >
                {qp}
              </button>
            ))}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              sendQuestion();
            }}
            className="p-3 border-t border-border flex items-center gap-2"
          >
            <Input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask a platform question..."
              className="h-8 text-xs"
            />
            <Button type="submit" size="sm" disabled={loading || !input.trim()} className="h-8 px-2.5">
              <Send className="h-3.5 w-3.5" />
            </Button>
          </form>
        </div>
      )}
    </>
  );
}
