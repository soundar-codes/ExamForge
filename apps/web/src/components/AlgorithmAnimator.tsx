"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Play, Pause, RotateCcw, SkipBack, SkipForward, Maximize2, Minimize2 } from "lucide-react";
import {
  generateAlgorithmAnimation,
  type AnimationConfig,
  type AnimationStep,
} from "@/lib/coding-engine/animation-engine";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";

export interface QuestionMediaItem {
  id: string;
  url: string;
  fileName: string;
  mimeType: string;
  caption?: string;
  altText?: string;
  maxWidthPx?: number;
  isAnimatedGif?: boolean;
}

export function GifMediaCard({ item }: { item: QuestionMediaItem }) {
  const [paused, setPaused] = useState(false);
  const [nonce, setNonce] = useState(0);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  function togglePause() {
    if (!paused && imgRef.current && canvasRef.current) {
      const img = imgRef.current;
      const canvas = canvasRef.current;
      canvas.width = img.naturalWidth || img.width || 400;
      canvas.height = img.naturalHeight || img.height || 240;
      const ctx = canvas.getContext("2d");
      if (ctx) ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    }
    setPaused((p) => !p);
  }

  function replay() {
    setPaused(false);
    setNonce((n) => n + 1);
  }

  const src = nonce > 0 ? `${item.url}?r=${nonce}` : item.url;

  return (
    <div className="rounded-lg border border-border bg-muted/20 p-3 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-muted-foreground">
          {item.caption || item.altText || item.fileName}
        </span>
        {item.isAnimatedGif && (
          <div className="flex items-center gap-1">
            <Badge variant="outline" className="text-[10px]">Animated GIF</Badge>
            <Button size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={togglePause}>
              {paused ? <Play className="h-3 w-3 mr-1" /> : <Pause className="h-3 w-3 mr-1" />}
              {paused ? "Resume" : "Pause"}
            </Button>
            <Button size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={replay}>
              <RotateCcw className="h-3 w-3 mr-1" /> Replay
            </Button>
          </div>
        )}
      </div>

      {item.mimeType.startsWith("video/") ? (
        <video
          src={item.url}
          controls
          loop
          playsInline
          style={{ maxWidth: item.maxWidthPx || 480 }}
          className="w-full rounded border border-border"
        />
      ) : (
        <div className="relative inline-block max-w-full">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            ref={imgRef}
            src={src}
            alt={item.altText || item.fileName}
            loading="lazy"
            style={{ maxWidth: item.maxWidthPx || 480 }}
            className={`w-full rounded border border-border ${paused ? "hidden" : "block"}`}
          />
          <canvas
            ref={canvasRef}
            style={{ maxWidth: item.maxWidthPx || 480 }}
            className={`w-full rounded border border-border ${paused ? "block" : "hidden"}`}
          />
        </div>
      )}
    </div>
  );
}

export function AlgorithmAnimator({
  config,
  fallbackSampleInput,
}: {
  config: AnimationConfig;
  fallbackSampleInput?: string;
}) {
  const anim = useMemo(
    () => generateAlgorithmAnimation(config, fallbackSampleInput),
    [config, fallbackSampleInput]
  );

  const [stepIdx, setStepIdx] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<number>(1);
  const [expanded, setExpanded] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);

  useEffect(() => {
    if (typeof window !== "undefined" && window.matchMedia) {
      setReducedMotion(window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    }
  }, []);

  useEffect(() => {
    setStepIdx(0);
    setPlaying(false);
  }, [config.algorithm, config.sampleInput, fallbackSampleInput]);

  useEffect(() => {
    if (!playing || !anim || anim.steps.length === 0) return;
    const delayMs = Math.round(950 / speed);
    const timer = setInterval(() => {
      setStepIdx((prev) => {
        if (prev + 1 >= anim.steps.length) {
          setPlaying(false);
          return prev;
        }
        return prev + 1;
      });
    }, delayMs);
    return () => clearInterval(timer);
  }, [playing, speed, anim]);

  if (!anim || anim.steps.length === 0) return null;

  const step: AnimationStep = anim.steps[Math.min(stepIdx, anim.steps.length - 1)];

  return (
    <div
      className={`rounded-lg border border-border bg-muted/20 p-3 space-y-2.5 ${
        expanded ? "fixed inset-4 z-50 bg-background shadow-2xl overflow-auto flex flex-col justify-between" : ""
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold">{anim.title}</span>
          <Badge variant="outline" className="text-[10px]">
            Step {stepIdx + 1} / {anim.steps.length}
          </Badge>
        </div>
        <div className="flex items-center gap-1">
          <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => { setPlaying(false); setStepIdx((i) => Math.max(0, i - 1)); }}>
            <SkipBack className="h-3.5 w-3.5" />
          </Button>
          <Button size="sm" variant="default" className="h-7 px-2.5 text-xs" onClick={() => setPlaying((p) => !p)}>
            {playing ? <Pause className="h-3.5 w-3.5 mr-1" /> : <Play className="h-3.5 w-3.5 mr-1" />}
            {playing ? "Pause" : "Play"}
          </Button>
          <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => { setPlaying(false); setStepIdx((i) => Math.min(anim.steps.length - 1, i + 1)); }}>
            <SkipForward className="h-3.5 w-3.5" />
          </Button>
          <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => { setStepIdx(0); setPlaying(true); }}>
            <RotateCcw className="h-3.5 w-3.5" />
          </Button>
          <select
            aria-label="Animation playback speed"
            className="h-7 rounded border border-input bg-background px-1.5 text-xs"
            value={speed}
            onChange={(e) => setSpeed(Number(e.target.value))}
          >
            <option value={0.5}>0.5x</option>
            <option value={1}>1x</option>
            <option value={1.5}>1.5x</option>
            <option value={2}>2x</option>
          </select>
          <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => setExpanded((e) => !e)}>
            {expanded ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
          </Button>
        </div>
      </div>

      <input
        type="range"
        min={0}
        max={anim.steps.length - 1}
        value={stepIdx}
        onChange={(e) => { setPlaying(false); setStepIdx(Number(e.target.value)); }}
        className="w-full accent-primary h-1.5"
        aria-label="Animation step timeline"
      />

      {/* Visualization Canvas */}
      <div className="rounded border border-border bg-slate-950 p-3 text-slate-100 overflow-x-auto">
        {anim.kind === "graph_svg" && step.nodes && (
          <svg viewBox="0 0 420 230" className="w-full max-w-md mx-auto h-auto">
            <defs>
              <marker id="anim-arr" markerWidth="7" markerHeight="7" refX="18" refY="3.5" orient="auto">
                <polygon points="0 0, 7 3.5, 0 7" fill="#94a3b8" />
              </marker>
            </defs>
            {(step.edges || []).map((e) => {
              const u = step.nodes!.find((n) => n.id === e.from);
              const v = step.nodes!.find((n) => n.id === e.to);
              if (!u || !v) return null;
              const hi = step.highlightedEdges.includes(e.id);
              return (
                <g key={e.id}>
                  <line
                    x1={u.x}
                    y1={u.y}
                    x2={v.x}
                    y2={v.y}
                    stroke={hi ? "#f59e0b" : "#475569"}
                    strokeWidth={hi ? 2.5 : 1.5}
                    markerEnd={e.directed ? "url(#anim-arr)" : undefined}
                    style={{ transition: reducedMotion ? "none" : "stroke 0.25s ease" }}
                  />
                  {e.weight !== undefined && (
                    <text x={(u.x + v.x) / 2} y={(u.y + v.y) / 2 - 4} fill="#fbbf24" fontSize="10" textAnchor="middle">
                      {String(e.weight)}
                    </text>
                  )}
                </g>
              );
            })}
            {step.nodes.map((n) => {
              const isCur = step.currentIds.includes(n.id);
              const isVis = step.visitedIds.includes(n.id);
              const fill = isCur ? "#b45309" : isVis ? "#047857" : "#0f172a";
              const stroke = isCur ? "#fbbf24" : isVis ? "#34d399" : "#38bdf8";
              const ptrs = step.pointers.filter((p) => p.targetId === n.id);
              return (
                <g key={n.id}>
                  <circle
                    cx={n.x}
                    cy={n.y}
                    r={16}
                    fill={fill}
                    stroke={stroke}
                    strokeWidth={2}
                    style={{ transition: reducedMotion ? "none" : "fill 0.25s ease, stroke 0.25s ease" }}
                  />
                  <text x={n.x} y={n.y + 4} textAnchor="middle" fill="#f8fafc" fontSize="12" fontFamily="monospace">
                    {n.label}
                  </text>
                  {ptrs.map((p, pi) => (
                    <text
                      key={p.label}
                      x={n.x}
                      y={n.y - 22 - pi * 12}
                      textAnchor="middle"
                      fill={p.color}
                      fontSize="10"
                      fontWeight="bold"
                      fontFamily="monospace"
                    >
                      {p.label}
                    </text>
                  ))}
                </g>
              );
            })}
          </svg>
        )}

        {anim.kind === "array_bars" && step.arrayState && (
          <div className="flex flex-wrap items-end justify-center gap-2 py-3">
            {step.arrayState.map((val, idx) => {
              const id = `a${idx}`;
              const isCur = step.currentIds.includes(id);
              const isVis = step.visitedIds.includes(id);
              const ptrs = step.pointers.filter((p) => p.targetId === id);
              return (
                <div key={idx} className="flex flex-col items-center gap-1">
                  <div className="text-[10px] font-mono h-4 text-amber-400">
                    {ptrs.map((p) => p.label).join("/")}
                  </div>
                  <div
                    className={`w-10 h-10 rounded border flex items-center justify-center font-mono text-xs font-bold ${
                      isCur
                        ? "bg-amber-700 border-amber-400"
                        : isVis
                        ? "bg-emerald-800 border-emerald-400"
                        : "bg-slate-900 border-sky-500"
                    }`}
                  >
                    {val}
                  </div>
                  <div className="text-[10px] text-slate-400 font-mono">[{idx}]</div>
                </div>
              );
            })}
          </div>
        )}

        {anim.kind === "matrix_grid" && step.matrixState && (
          <div className="inline-grid gap-1 mx-auto" style={{ gridTemplateColumns: `repeat(${step.matrixState[0]?.length || 1}, minmax(0, 1fr))` }}>
            {step.matrixState.flatMap((row, r) =>
              row.map((cell, c) => {
                const id = `m${r}_${c}`;
                const isCur = step.currentIds.includes(id);
                const isVis = step.visitedIds.includes(id);
                return (
                  <div
                    key={id}
                    className={`w-9 h-9 rounded border flex items-center justify-center font-mono text-xs ${
                      isCur ? "bg-amber-700 border-amber-400" : isVis ? "bg-emerald-800 border-emerald-400" : "bg-slate-900 border-slate-600"
                    }`}
                  >
                    {cell}
                  </div>
                );
              })
            )}
          </div>
        )}

        {(anim.kind === "stack_queue" || anim.kind === "dp_table") && (
          <div className="flex flex-wrap items-center justify-center gap-2 py-2">
            {(step.stackQueueState || step.dpTable || []).map((v, i) => (
              <div key={i} className="px-3 py-1.5 rounded border border-sky-500 bg-slate-900 font-mono text-xs">
                {anim.kind === "dp_table" ? `dp[${i}]=${v}` : String(v)}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Step Description & Output */}
      <div className="text-xs space-y-1">
        <div className="font-medium text-foreground">{step.description}</div>
        {step.outputSoFar.length > 0 && (
          <div className="text-[11px] font-mono text-muted-foreground">
            Output: [{step.outputSoFar.join(", ")}]
          </div>
        )}
        {step.beforeSummary && step.afterSummary && (
          <div className="text-[11px] font-mono text-muted-foreground">
            Before: {step.beforeSummary} → After: {step.afterSummary}
          </div>
        )}
      </div>
    </div>
  );
}
