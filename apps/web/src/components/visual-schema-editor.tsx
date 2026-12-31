"use client";

import React, { useMemo, useState } from "react";
import { Plus, Trash2, Code2, Sparkles, AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { generateStarterCodeForLanguage } from "@/lib/coding-engine/starter-generator";
import { detectFunctionSchemaSuggestion } from "@/lib/coding-engine/schema-detector";
import type {
  CanonicalQuestionSpec,
  CodingLanguage,
  ParamType,
  QuestionExecutionMode,
  QuestionParameter,
  ReturnType,
} from "@/lib/coding-engine/types";

const PARAM_TYPES: ParamType[] = [
  "int", "long", "double", "boolean", "string",
  "int[]", "long[]", "double[]", "string[]",
  "int[][]", "int[][][]", "char[][]",
  "ListNode", "ListNodeCycle", "IndexedListNode",
  "TreeNode", "NaryNode", "GraphAdj", "WeightedEdges",
];

const RETURN_TYPES: ReturnType[] = [
  "int", "long", "double", "boolean", "string", "void",
  "int[]", "long[]", "string[]", "int[][]",
  "ListNode", "TreeNode",
];

export interface VisualSchemaValue {
  executionMode: QuestionExecutionMode;
  functionName: string;
  parameters: QuestionParameter[];
  returnType: ReturnType;
  hintEnabled: boolean;
}

export function VisualSchemaEditor({
  title,
  statement,
  sampleInput,
  sampleExpectedOutput,
  value,
  onChange,
}: {
  title: string;
  statement: string;
  sampleInput?: string;
  sampleExpectedOutput?: string;
  value: VisualSchemaValue;
  onChange: (next: VisualSchemaValue) => void;
}) {
  const [previewLang, setPreviewLang] = useState<CodingLanguage>("cpp");

  const previewSpec: CanonicalQuestionSpec = useMemo(() => {
    const ds = new Set<string>();
    for (const p of value.parameters) {
      if (p.type === "TreeNode") ds.add("TreeNode");
      if (p.type === "ListNode" || p.type === "ListNodeCycle") ds.add("ListNode");
      if (p.type === "IndexedListNode") ds.add("IndexedListNode");
    }
    return {
      id: "preview",
      title: title || "Preview",
      difficulty: "Medium",
      category: "Algorithms",
      description: statement || "",
      constraints: "",
      executionMode: value.executionMode,
      schemaVersion: 2,
      harnessVersion: "2.0.0",
      functionName: value.functionName || "solve",
      parameters: value.parameters,
      returnType: value.returnType,
      dataStructures: Array.from(ds),
      comparisonMode: value.returnType.includes("[]") ? "ARRAY_EXACT" : "EXACT_INT",
      diagramConfig: { type: "none" },
    };
  }, [title, statement, value]);

  const starterPreview = useMemo(
    () => generateStarterCodeForLanguage(previewSpec, previewLang),
    [previewSpec, previewLang]
  );

  const suggestion = useMemo(
    () =>
      detectFunctionSchemaSuggestion({
        title,
        statement,
        sampleInput,
        sampleExpectedOutput,
        functionName: value.functionName,
      }),
    [title, statement, sampleInput, sampleExpectedOutput, value.functionName]
  );

  const validationError =
    value.executionMode === "FUNCTION" && (!value.functionName.trim() || value.parameters.length === 0)
      ? "FUNCTION mode requires a valid function name and at least one parameter."
      : null;

  return (
    <div className="space-y-4 rounded-lg border border-border bg-muted/15 p-3.5" data-testid="visual-schema-editor">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Code2 className="h-4 w-4 text-primary" />
          <span className="text-xs font-semibold">Function Contract Schema (No JSON Required)</span>
          <Badge variant="outline" className="text-[10px]">
            {value.executionMode}
          </Badge>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-7 text-xs gap-1"
          onClick={() =>
            onChange({
              ...value,
              executionMode: suggestion.executionMode,
              functionName: suggestion.functionName,
              parameters: suggestion.parameters.length ? suggestion.parameters : value.parameters,
              returnType: suggestion.returnType,
            })
          }
        >
          <Sparkles className="h-3 w-3" />
          Auto-Detect Schema ({suggestion.confidence})
        </Button>
      </div>

      {suggestion.ambiguousFields.length > 0 && (
        <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-[11px] flex items-start gap-2 text-amber-800 dark:text-amber-200">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
          <span>
            Review uncertain fields before publishing: {suggestion.ambiguousFields.join(", ")}
          </span>
        </div>
      )}

      <div className="grid sm:grid-cols-3 gap-3">
        <div>
          <Label className="text-xs">Execution Mode</Label>
          <select
            className="flex h-8 w-full rounded-md border border-input bg-background px-2 text-xs"
            value={value.executionMode}
            onChange={(e) => onChange({ ...value, executionMode: e.target.value as QuestionExecutionMode })}
          >
            <option value="FUNCTION">FUNCTION (LeetCode-style)</option>
            <option value="STDIO">STDIO (Legacy full program)</option>
          </select>
        </div>
        <div>
          <Label className="text-xs">Function Name</Label>
          <Input
            className="h-8 text-xs font-mono"
            value={value.functionName}
            placeholder="stationDistances"
            onChange={(e) => onChange({ ...value, functionName: e.target.value.replace(/\s+/g, "") })}
          />
        </div>
        <div>
          <Label className="text-xs">Return Type</Label>
          <select
            className="flex h-8 w-full rounded-md border border-input bg-background px-2 text-xs font-mono"
            value={value.returnType}
            onChange={(e) => onChange({ ...value, returnType: e.target.value as ReturnType })}
          >
            {RETURN_TYPES.map((rt) => (
              <option key={rt} value={rt}>{rt}</option>
            ))}
          </select>
        </div>
      </div>

      {value.executionMode === "FUNCTION" && (
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <Label className="text-xs">Parameters ({value.parameters.length})</Label>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 text-xs gap-1"
              onClick={() =>
                onChange({
                  ...value,
                  parameters: [...value.parameters, { name: `arg${value.parameters.length + 1}`, type: "int" }],
                })
              }
            >
              <Plus className="h-3 w-3" /> Add Parameter
            </Button>
          </div>
          {value.parameters.map((p, idx) => (
            <div key={idx} className="flex items-center gap-2">
              <Input
                className="h-8 text-xs font-mono flex-1"
                value={p.name}
                placeholder="paramName"
                onChange={(e) => {
                  const next = value.parameters.slice();
                  next[idx] = { ...p, name: e.target.value.replace(/\s+/g, "") };
                  onChange({ ...value, parameters: next });
                }}
              />
              <select
                className="flex h-8 rounded-md border border-input bg-background px-2 text-xs font-mono w-40"
                value={p.type}
                onChange={(e) => {
                  const next = value.parameters.slice();
                  next[idx] = { ...p, type: e.target.value as ParamType };
                  onChange({ ...value, parameters: next });
                }}
              >
                {PARAM_TYPES.map((pt) => (
                  <option key={pt} value={pt}>{pt}</option>
                ))}
              </select>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-8 px-2"
                onClick={() => onChange({ ...value, parameters: value.parameters.filter((_, i) => i !== idx) })}
                aria-label="Remove parameter"
              >
                <Trash2 className="h-3.5 w-3.5 text-destructive" />
              </Button>
            </div>
          ))}
        </div>
      )}

      {validationError && <p className="text-xs text-destructive font-medium">{validationError}</p>}

      <label className="flex items-center gap-2 text-xs cursor-pointer">
        <input
          type="checkbox"
          checked={value.hintEnabled}
          onChange={(e) => onChange({ ...value, hintEnabled: e.target.checked })}
        />
        Enable interactive animated concept hints for students
      </label>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            Starter Code Preview
          </span>
          <div className="inline-flex rounded border border-border overflow-hidden text-[11px]">
            {(["c", "cpp", "java", "python"] as CodingLanguage[]).map((lg) => (
              <button
                key={lg}
                type="button"
                onClick={() => setPreviewLang(lg)}
                className={`px-2 py-0.5 font-mono uppercase cursor-pointer ${
                  previewLang === lg ? "bg-primary text-primary-foreground" : "bg-background hover:bg-muted"
                }`}
              >
                {lg}
              </button>
            ))}
          </div>
        </div>
        <pre className="rounded-md border border-border bg-background p-2.5 text-[11px] font-mono overflow-x-auto max-h-48">
          <code>{starterPreview}</code>
        </pre>
      </div>
    </div>
  );
}
