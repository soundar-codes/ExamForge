"use client";

import React, { useEffect, useState } from "react";
import Editor from "@monaco-editor/react";
import { LANGUAGES, LANGUAGE_LABELS, SupportedLanguage } from "@exam/shared";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

export default function TeacherTemplatesPage() {
  const [scope, setScope] = useState<"EXAM" | "QUESTION">("QUESTION");
  const [targetId, setTargetId] = useState("");
  const [items, setItems] = useState<{ id: string; title: string }[]>([]);
  const [lang, setLang] = useState<SupportedLanguage>("python");
  const [headCode, setHeadCode] = useState("");
  const [bodyCode, setBodyCode] = useState("def {{function_name}}():\n    pass\n");
  const [tailCode, setTailCode] = useState("");
  const [msg, setMsg] = useState("");

  useEffect(() => {
    const url = scope === "EXAM" ? "/api/teacher/exams" : "/api/teacher/questions?type=CODING";
    fetch(url)
      .then((r) => r.json())
      .then((d) => {
        const list = scope === "EXAM" ? d.exams : d.questions;
        setItems(list ?? []);
        if (list?.[0]?.id) setTargetId(list[0].id);
      });
  }, [scope]);

  async function save() {
    if (!targetId) return;
    setMsg("");
    const res = await fetch("/api/teacher/templates", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        scope,
        examId: scope === "EXAM" ? targetId : null,
        questionId: scope === "QUESTION" ? targetId : null,
        language: lang,
        headCode,
        bodyCode,
        tailCode,
      }),
    });
    if (res.ok) setMsg("Template saved!");
  }

  const monacoLang = lang === "cpp" || lang === "c" ? "cpp" : lang;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <select className="h-9 rounded-md border border-input bg-background px-3 text-sm" value={scope} onChange={(e) => setScope(e.target.value as never)}>
          <option value="QUESTION">Question Override</option>
          <option value="EXAM">Exam Override</option>
        </select>
        <select className="h-9 rounded-md border border-input bg-background px-3 text-sm min-w-[220px]" value={targetId} onChange={(e) => setTargetId(e.target.value)}>
          {items.map((it) => (
            <option key={it.id} value={it.id}>{it.title}</option>
          ))}
        </select>
        <select className="h-9 rounded-md border border-input bg-background px-3 text-sm" value={lang} onChange={(e) => setLang(e.target.value as never)}>
          {LANGUAGES.map((l) => (
            <option key={l} value={l}>{LANGUAGE_LABELS[l]}</option>
          ))}
        </select>
        <Button onClick={save}>Save Template</Button>
        {msg && <span className="text-sm text-emerald-600">{msg}</span>}
      </div>

      <div className="grid md:grid-cols-3 gap-4">
        <Card>
          <CardHeader className="py-3"><CardTitle className="text-sm">Head (Locked)</CardTitle></CardHeader>
          <CardContent className="p-0"><Editor height="260px" language={monacoLang} value={headCode} onChange={(v) => setHeadCode(v ?? "")} options={{ minimap: { enabled: false } }} /></CardContent>
        </Card>
        <Card>
          <CardHeader className="py-3"><CardTitle className="text-sm">Body (Editable)</CardTitle></CardHeader>
          <CardContent className="p-0"><Editor height="260px" language={monacoLang} value={bodyCode} onChange={(v) => setBodyCode(v ?? "")} options={{ minimap: { enabled: false } }} /></CardContent>
        </Card>
        <Card>
          <CardHeader className="py-3"><CardTitle className="text-sm">Tail (Locked)</CardTitle></CardHeader>
          <CardContent className="p-0"><Editor height="260px" language={monacoLang} value={tailCode} onChange={(v) => setTailCode(v ?? "")} options={{ minimap: { enabled: false } }} /></CardContent>
        </Card>
      </div>
    </div>
  );
}
