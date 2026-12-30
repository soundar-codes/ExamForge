"use client";

import React, { useState } from "react";
import { Lightbulb, X, BookOpen, Film, Compass } from "lucide-react";
import type { QuestionHintConfig } from "@/lib/coding-engine/hint-generator";
import { AlgorithmAnimator, GifMediaCard, type QuestionMediaItem } from "./AlgorithmAnimator";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";

export function HintPanel({
  open,
  onClose,
  hintConfig,
  sampleInput,
  mediaAssets,
  onLogHintLevel,
}: {
  open: boolean;
  onClose: () => void;
  hintConfig: QuestionHintConfig;
  sampleInput?: string;
  mediaAssets?: QuestionMediaItem[];
  onLogHintLevel?: (level: 1 | 2 | 3) => void;
}) {
  const [activeLevel, setActiveLevel] = useState<1 | 2 | 3>(1);

  if (!open) return null;

  function selectLevel(level: 1 | 2 | 3) {
    setActiveLevel(level);
    onLogHintLevel?.(level);
  }

  return (
    <div
      data-testid="hint-panel"
      className="rounded-lg border border-amber-500/40 bg-amber-500/5 p-4 space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Lightbulb className="h-4 w-4 text-amber-500" />
          <span className="text-xs font-semibold">Interactive Question Understanding &amp; Hints</span>
          <Badge variant="outline" className="text-[10px]">No Marks Deducted</Badge>
        </div>
        <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={onClose}>
          <X className="h-3.5 w-3.5 mr-1" /> Close
        </Button>
      </div>

      {/* Level Switcher */}
      <div className="flex flex-wrap gap-1.5">
        <Button
          size="sm"
          variant={activeLevel === 1 ? "default" : "outline"}
          className="h-7 text-xs"
          disabled={!hintConfig.level1.enabled}
          onClick={() => selectLevel(1)}
        >
          <BookOpen className="h-3 w-3 mr-1" /> Level 1: Simple Explanation
        </Button>
        <Button
          size="sm"
          variant={activeLevel === 2 ? "default" : "outline"}
          className="h-7 text-xs"
          disabled={!hintConfig.level2.enabled}
          onClick={() => selectLevel(2)}
        >
          <Film className="h-3 w-3 mr-1" /> Level 2: Visual Animation
        </Button>
        <Button
          size="sm"
          variant={activeLevel === 3 ? "default" : "outline"}
          className="h-7 text-xs"
          disabled={!hintConfig.level3.enabled}
          onClick={() => selectLevel(3)}
        >
          <Compass className="h-3 w-3 mr-1" /> Level 3: Approach Guidance
        </Button>
      </div>

      {/* Level 1 */}
      {activeLevel === 1 && hintConfig.level1.enabled && (
        <div className="space-y-2 text-xs">
          <div>
            <span className="font-semibold">What the problem asks: </span>
            <span className="text-muted-foreground">{hintConfig.level1.simpleExplanation}</span>
          </div>
          <div>
            <span className="font-semibold">Input: </span>
            <span className="text-muted-foreground">{hintConfig.level1.inputMeaning}</span>
          </div>
          <div>
            <span className="font-semibold">Expected Output: </span>
            <span className="text-muted-foreground">{hintConfig.level1.outputMeaning}</span>
          </div>
          <div>
            <span className="font-semibold">Key Constraints: </span>
            <span className="text-muted-foreground">{hintConfig.level1.constraintsSummary}</span>
          </div>
        </div>
      )}

      {/* Level 2 */}
      {activeLevel === 2 && hintConfig.level2.enabled && (
        <div className="space-y-3">
          {hintConfig.level2.visualSummary && (
            <p className="text-xs text-muted-foreground">{hintConfig.level2.visualSummary}</p>
          )}
          <AlgorithmAnimator
            config={hintConfig.level2.animationConfig}
            fallbackSampleInput={sampleInput}
          />
          {mediaAssets && mediaAssets.length > 0 && (
            <div className="space-y-2">
              {mediaAssets.map((m) => (
                <GifMediaCard key={m.id} item={m} />
              ))}
            </div>
          )}
        </div>
      )}

      {/* Level 3 */}
      {activeLevel === 3 && (
        <div className="space-y-2 text-xs">
          {hintConfig.level3.enabled ? (
            <>
              <div>
                <span className="font-semibold">Conceptual Guidance: </span>
                <span className="text-muted-foreground">{hintConfig.level3.approachGuidance}</span>
              </div>
              {hintConfig.level3.suggestedDataStructures.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-semibold">Suggested Structures:</span>
                  {hintConfig.level3.suggestedDataStructures.map((ds) => (
                    <Badge key={ds} variant="secondary" className="text-[10px]">
                      {ds}
                    </Badge>
                  ))}
                </div>
              )}
              {hintConfig.level3.complexityHint && (
                <div className="text-muted-foreground font-mono text-[11px]">
                  Target Complexity: {hintConfig.level3.complexityHint}
                </div>
              )}
            </>
          ) : (
            <p className="text-muted-foreground">
              Level 3 approach hints are disabled by your instructor for this examination.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
