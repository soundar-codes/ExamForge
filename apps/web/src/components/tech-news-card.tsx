"use client";

import React, { useState } from "react";
import { motion } from "framer-motion";
import { Badge } from "@/components/ui/badge";
import { ExternalLink, GraduationCap, Lightbulb, Sparkles } from "lucide-react";
import { EF_EASE, EF_TIMING } from "@/components/motion-primitives";

export interface TechNewsItem {
  id: string;
  title: string;
  url: string;
  summary: string;
  category: string;
  sourceName: string;
  publishedAt: string;
  thumbnailUrl?: string | null;
  whyItMatters: string;
  studentLearning?: {
    concepts?: string;
    skills?: string;
    projectIdea?: string;
    interviewRelevance?: string;
    careerRelevance?: string;
  } | null;
  isFeatured?: boolean;
}

const CATEGORY_GRADIENTS: Record<string, string> = {
  "Artificial Intelligence and Machine Learning": "from-indigo-600/25 via-violet-500/15 to-slate-900/40",
  "Generative AI and LLMs": "from-violet-600/25 via-indigo-500/15 to-slate-900/40",
  "Cybersecurity and Ethical Hacking": "from-rose-600/25 via-amber-500/15 to-slate-900/40",
  "Cloud Computing and DevOps": "from-sky-600/25 via-cyan-500/15 to-slate-900/40",
  "Database Technologies": "from-emerald-600/25 via-teal-500/15 to-slate-900/40",
};

export function TechNewsCard({
  article,
  featured = false,
}: {
  article: TechNewsItem;
  featured?: boolean;
}) {
  const [imgFailed, setImgFailed] = useState(false);
  const [showLearn, setShowLearn] = useState(false);
  const grad = CATEGORY_GRADIENTS[article.category] || "from-indigo-600/20 via-slate-500/10 to-slate-900/30";
  const pubDate = new Date(article.publishedAt).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });

  return (
    <motion.article
      whileHover={{ y: -3 }}
      transition={{ duration: EF_TIMING.interactive, ease: EF_EASE }}
      data-testid="tech-news-card"
      className="group rounded-xl border border-border bg-card overflow-hidden flex flex-col justify-between shadow-xs hover:shadow-md hover:border-primary/40 transition-colors"
    >
      <div>
        {/* Thumbnail / Fallback */}
        <div className={`relative h-40 w-full overflow-hidden bg-gradient-to-br ${grad} border-b border-border/60`}>
          {article.thumbnailUrl && !imgFailed ? (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img
              src={article.thumbnailUrl}
              alt={article.title}
              loading="lazy"
              onError={() => setImgFailed(true)}
              className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
            />
          ) : (
            <div className="h-full w-full flex flex-col items-start justify-end p-4">
              <Sparkles className="h-6 w-6 text-primary/70 mb-2" />
              <span className="text-[11px] font-mono uppercase tracking-wider text-muted-foreground">
                {article.sourceName}
              </span>
            </div>
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-black/55 via-transparent to-transparent pointer-events-none" />
          <div className="absolute top-2.5 left-2.5 right-2.5 flex items-center justify-between gap-2">
            <Badge variant="secondary" className="text-[10px] bg-background/90 backdrop-blur-xs truncate max-w-[75%]">
              {article.category}
            </Badge>
            {featured && (
              <Badge className="text-[10px]">Featured</Badge>
            )}
          </div>
          <div className="absolute bottom-2 left-3 right-3 flex items-center justify-between text-[11px] text-white/90 font-medium">
            <span>{article.sourceName}</span>
            <time dateTime={article.publishedAt}>{pubDate}</time>
          </div>
        </div>

        {/* Body */}
        <div className="p-4 space-y-2.5">
          <h3 className="font-semibold text-sm leading-snug line-clamp-2 group-hover:text-primary transition-colors">
            {article.title}
          </h3>
          <p className="text-xs text-muted-foreground leading-relaxed line-clamp-3">
            {article.summary}
          </p>

          <div className="rounded-lg bg-muted/40 border border-border/70 p-2.5 space-y-1">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-foreground">
              <Lightbulb className="h-3.5 w-3.5 text-primary shrink-0" />
              <span>Why It Matters for CS Students</span>
            </div>
            <p className="text-[11px] text-muted-foreground leading-relaxed">
              {article.whyItMatters}
            </p>
          </div>

          {article.studentLearning && (
            <div>
              <button
                type="button"
                onClick={() => setShowLearn((v) => !v)}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-primary hover:underline cursor-pointer"
              >
                <GraduationCap className="h-3.5 w-3.5" />
                <span>{showLearn ? "Hide learning guide" : "What should a CS student learn from this?"}</span>
              </button>
              {showLearn && (
                <div className="mt-2 rounded-lg border border-primary/20 bg-primary/5 p-2.5 text-[11px] space-y-1 text-muted-foreground">
                  {article.studentLearning.concepts && (
                    <div><strong className="text-foreground">Concepts:</strong> {article.studentLearning.concepts}</div>
                  )}
                  {article.studentLearning.skills && (
                    <div><strong className="text-foreground">Skills:</strong> {article.studentLearning.skills}</div>
                  )}
                  {article.studentLearning.projectIdea && (
                    <div><strong className="text-foreground">Project Idea:</strong> {article.studentLearning.projectIdea}</div>
                  )}
                  {article.studentLearning.interviewRelevance && (
                    <div><strong className="text-foreground">Interview:</strong> {article.studentLearning.interviewRelevance}</div>
                  )}
                  {article.studentLearning.careerRelevance && (
                    <div><strong className="text-foreground">Careers:</strong> {article.studentLearning.careerRelevance}</div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Footer */}
      <div className="px-4 py-2.5 border-t border-border/60 bg-muted/20 flex items-center justify-between">
        <span className="text-[11px] text-muted-foreground">{article.sourceName}</span>
        <a
          href={article.url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
        >
          Read Article
          <ExternalLink className="h-3 w-3" />
        </a>
      </div>
    </motion.article>
  );
}
