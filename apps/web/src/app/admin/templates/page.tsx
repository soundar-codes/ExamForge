"use client";

import React, { useEffect, useState } from "react";
import Editor from "@monaco-editor/react";
import { LANGUAGES, LANGUAGE_LABELS, SupportedLanguage } from "@exam/shared";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/input";

interface TemplateRow {
  id: string;
  scope: string;
  language: SupportedLanguage;
  headCode: string;
  bodyCode: string;
  tailCode: string;
}

export default function AdminTemplatesPage() {
  const [templates, setTemplates] = useState<TemplateRow[]>([]);
  const [lang, setLang] = useState<SupportedLanguage>("python");
  const [headCode, setHeadCode] = useState("");
  const [bodyCode, setBodyCode] = useState("");
  const [tailCode, setTailCode] = useState("");
  const [savedMsg, setSavedMsg] = useState("");

  async function load() {
    const res = await fetch("/api/teacher/templates?scope=GLOBAL");
    if (res.ok) {
      const data = await res.json();
      setTemplates(data.templates);
      const found = data.templates.find((t: TemplateRow) => t.language === lang);
      if (found) {
        setHeadCode(found.headCode);
        setBodyCode(found.bodyCode);
        setTailCode(found.tailCode);
      }
    }
  }

  useEffect(() => {
    load();
  }, []);

  useEffect(() => {
    const found = templates.find((t) => t.language === lang);
    setHeadCode(found?.headCode ?? "");
    setBodyCode(found?.bodyCode ?? "");
    setTailCode(found?.tailCode ?? "");
  }, [lang, templates]);

  async function save() {
    setSavedMsg("");
    const res = await fetch("/api/teacher/templates", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ scope: "GLOBAL", language: lang, headCode, bodyCode, tailCode }),
    });
    if (res.ok) {
      setSavedMsg("Global template saved!");
      load();
    }
  }

  const monacoLang = lang === "cpp" || lang === "c" ? "cpp" : lang;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div className="flex gap-2">
          {LANGUAGES.map((l) => (
            <Button key={l} variant={lang === l ? "default" : "outline"} size="sm" onClick={() => setLang(l)}>
              {LANGUAGE_LABELS[l]}
            </Button>
          ))}
        </div>
        <div className="flex items-center gap-3">
          {savedMsg && <span className="text-sm text-emerald-600">{savedMsg}</span>}
          <Button onClick={save}>Save Global Template</Button>
        </div>
      </div>

      <p className="text-xs text-muted-foreground">
        Supports template variables like <code>{"{{function_name}}"}</code>. Head and tail are locked for students; body is editable.
      </p>

      <div className="grid md:grid-cols-3 gap-4">
        <Card>
          <CardHeader className="py-3">
            <CardTitle className="text-sm">Locked Head Code</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <Editor height="280px" language={monacoLang} value={headCode} onChange={(v) => setHeadCode(v ?? "")} options={{ minimap: { enabled: false } }} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="py-3">
            <CardTitle className="text-sm">Editable Body Code</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <Editor height="280px" language={monacoLang} value={bodyCode} onChange={(v) => setBodyCode(v ?? "")} options={{ minimap: { enabled: false } }} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="py-3">
            <CardTitle className="text-sm">Locked Tail Code</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <Editor height="280px" language={monacoLang} value={tailCode} onChange={(v) => setTailCode(v ?? "")} options={{ minimap: { enabled: false } }} />
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
