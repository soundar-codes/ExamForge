"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { motion } from "framer-motion";
import {
  ArrowRight,
  BarChart3,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Code2,
  Cpu,
  ExternalLink,
  Flag,
  ListChecks,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Star,
  Terminal,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { TechNewsCard, type TechNewsItem } from "@/components/tech-news-card";
import { FeedbackAndIssuePanel } from "@/components/feedback-issue-panel";
import { EF_EASE, EF_TIMING } from "@/components/motion-primitives";

interface DailyLearningItem {
  id: string;
  category: string;
  topic: string;
  explanation: string;
  exampleCode: string;
  learnMoreUrl?: string | null;
}

interface PublicReview {
  id: string;
  displayName: string;
  role: string;
  rating: number;
  comment: string;
  createdAt: string;
}

const LEARNING_LABELS: Record<string, string> = {
  DSA: "DSA Concept",
  SQL_DBMS: "SQL / DBMS",
  OS: "Operating Systems",
  NETWORKS: "Computer Networks",
  PROGRAMMING: "Programming Tip",
  CYBERSECURITY: "Cybersecurity",
  INTERVIEW: "Interview Question",
};

const QUICK_CATEGORIES = [
  "ALL",
  "Artificial Intelligence and Machine Learning",
  "Generative AI and LLMs",
  "Cybersecurity and Ethical Hacking",
  "Programming Languages and Frameworks",
  "Cloud Computing and DevOps",
  "Database Technologies",
];

export function LandingContentSections() {
  const [articles, setArticles] = useState<TechNewsItem[]>([]);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);
  const [newsLoading, setNewsLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [degraded, setDegraded] = useState(false);
  const [category, setCategory] = useState("ALL");
  const [search, setSearch] = useState("");

  const [dailyItems, setDailyItems] = useState<DailyLearningItem[]>([]);
  const [learningLoading, setLearningLoading] = useState(true);

  const [reviews, setReviews] = useState<PublicReview[]>([]);
  const [totalApproved, setTotalApproved] = useState(0);
  const [reviewIdx, setReviewIdx] = useState(0);
  const [reportMsg, setReportMsg] = useState("");

  // Optional authenticated feedback submission
  const [showReviewForm, setShowReviewForm] = useState(false);
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState("");
  const [anonymous, setAnonymous] = useState(false);
  const [fbStatus, setFbStatus] = useState("");

  const loadNews = useCallback(async () => {
    setNewsLoading(true);
    try {
      const qs = new URLSearchParams({ limit: "8" });
      if (category !== "ALL") qs.set("category", category);
      if (search.trim()) qs.set("q", search.trim());
      qs.set("latest", "1");
      const res = await fetch(`/api/tech-news?${qs.toString()}`);
      if (res.ok) {
        const d = await res.json();
        setArticles(d.articles || []);
        setLastUpdated(d.lastUpdated || null);
        setDegraded(Boolean(d.degraded));
      }
    } catch {
      setDegraded(true);
    } finally {
      setNewsLoading(false);
    }
  }, [category, search]);

  useEffect(() => {
    let lastCheck = Date.now();
    const refresh = () => {
      if (document.visibilityState === "visible" && Date.now() - lastCheck >= 15 * 60_000) {
        lastCheck = Date.now();
        void loadNews();
      }
    };
    const timer = setInterval(refresh, 60_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [loadNews]);

  useEffect(() => {
    const t = setTimeout(loadNews, 150);
    return () => clearTimeout(t);
  }, [loadNews]);

  useEffect(() => {
    let active = true;
    const loadLearning = async () => {
      try {
        const res = await fetch("/api/daily-learning");
        if (res.ok) {
          const data = await res.json();
          if (active) setDailyItems(data.items || []);
        }
      } catch {
        // Keep the last successful rotation while offline.
      } finally {
        if (active) setLearningLoading(false);
      }
    };
    void loadLearning();
    let day = Math.floor((Date.now() + 19_800_000) / 86_400_000);
    const checkDay = () => {
      const next = Math.floor((Date.now() + 19_800_000) / 86_400_000);
      if (document.visibilityState === "visible" && day !== next) {
        day = next;
        void loadLearning();
      }
    };
    const timer = setInterval(checkDay, 60_000);
    document.addEventListener("visibilitychange", checkDay);
    window.addEventListener("online", loadLearning);
    void fetch("/api/feedback").then(async res => {
      if (!res.ok) return;
      const data = await res.json();
      if (active) {
        setReviews(data.reviews || []);
        setTotalApproved(data.totalApproved || 0);
      }
    }).catch(() => {});
    return () => {
      active = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", checkDay);
      window.removeEventListener("online", loadLearning);
    };
  }, []);

  async function handleManualRefresh() {
    setRefreshing(true);
    try {
      await fetch("/api/tech-news/refresh", { method: "POST" });
      await loadNews();
    } finally {
      setRefreshing(false);
    }
  }

  async function handleReportReview(id: string) {
    setReportMsg("");
    const res = await fetch(`/api/feedback/${id}/report`, { method: "POST" });
    const d = await res.json().catch(() => ({}));
    setReportMsg(d.message || d.error || "Report recorded.");
  }

  async function submitFeedback(e: React.FormEvent) {
    e.preventDefault();
    setFbStatus("");
    const res = await fetch("/api/feedback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rating, comment, anonymous }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) {
      setFbStatus(d.error || "Sign in as a Student or Teacher to submit feedback.");
      return;
    }
    setFbStatus(d.message || "Feedback submitted for administrator approval.");
    setComment("");
  }

  const aiCyberArticles = articles.filter((a) =>
    /Artificial Intelligence|Generative AI|Cybersecurity/i.test(a.category)
  );

  return (
    <div className="space-y-0">
      {/* 2. Daily Tech Intelligence */}
      <div className="w-full border-y border-border/50 bg-muted/20 py-16 lg:py-20">
      <motion.section
        id="tech-intelligence"
        data-testid="daily-tech-intelligence-section"
        initial={{ opacity: 0, y: 18 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, margin: "-60px" }}
        transition={{ duration: EF_TIMING.page, ease: EF_EASE }}
        className="max-w-7xl mx-auto px-5 sm:px-8 lg:px-12 space-y-6"
      >
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div className="space-y-1.5">
            <Badge variant="outline" className="text-[11px]">Curated Engineering Feeds</Badge>
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight">Daily Tech Intelligence</h2>
            <p className="text-sm text-muted-foreground">
              Stay ahead. Learn what&apos;s changing. Build what&apos;s next.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {lastUpdated && (
              <span className="text-[11px] text-muted-foreground" data-testid="news-last-updated">
                Updated: {new Date(lastUpdated).toLocaleDateString()}
              </span>
            )}
            <Button size="sm" variant="outline" onClick={handleManualRefresh} disabled={refreshing} data-testid="refresh-news-btn">
              <RefreshCw className={`h-3.5 w-3.5 mr-1.5 ${refreshing ? "animate-spin" : ""}`} />
              {refreshing ? "Refreshing..." : "Refresh"}
            </Button>
            <Button size="sm" asChild>
              <Link href="/tech-updates">
                View All Updates <ArrowRight className="h-3.5 w-3.5 ml-1" />
              </Link>
            </Button>
          </div>
        </div>

        {/* Category filter + search */}
        <div className="flex flex-col lg:flex-row gap-3 items-stretch lg:items-center justify-between">
          <div className="flex flex-wrap gap-1.5">
            {QUICK_CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategory(cat)}
                className={`px-2.5 py-1 rounded-full text-[11px] font-medium border transition-colors cursor-pointer ${
                  category === cat
                    ? "bg-primary text-primary-foreground border-primary"
                    : "bg-card text-muted-foreground border-border hover:text-foreground"
                }`}
              >
                {cat === "ALL" ? "All Topics" : cat.replace(" and ", " & ")}
              </button>
            ))}
          </div>
          <div className="relative w-full lg:w-64 shrink-0">
            <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter articles..."
              className="pl-8 h-8 text-xs"
            />
          </div>
        </div>

        {degraded && (
          <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-700 dark:text-amber-300">
            Displaying cached articles while upstream RSS feeds are temporarily unavailable.
          </div>
        )}

        {newsLoading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="h-72 rounded-xl border border-border bg-muted/40 animate-pulse" />
            ))}
          </div>
        ) : articles.length === 0 ? (
          <div className="rounded-xl border border-border p-8 text-center text-xs text-muted-foreground">
            No articles match the selected filter. Click Refresh or View All Updates.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {articles.slice(0, 6).map((art) => (
              <TechNewsCard key={art.id} article={art} featured={art.isFeatured} />
            ))}
          </div>
        )}
      </motion.section>
      </div>

      {/* 3. Your Daily CS Knowledge */}
      <div className="w-full py-16 lg:py-20">
      <motion.section
        id="daily-cs"
        data-testid="daily-cs-knowledge-section"
        initial={{ opacity: 0, y: 18 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, margin: "-60px" }}
        transition={{ duration: EF_TIMING.page, ease: EF_EASE }}
        className="max-w-7xl mx-auto px-5 sm:px-8 lg:px-12 space-y-6"
      >
        <div className="space-y-1.5">
          <Badge variant="outline" className="text-[11px]">Rotated Daily</Badge>
          <h2 className="text-2xl sm:text-3xl font-bold tracking-tight">Your Daily CS Knowledge</h2>
          <p className="text-sm text-muted-foreground">
            Core DSA, DBMS, Operating Systems, Networking, Security &amp; Interview concepts refreshed daily.
          </p>
        </div>

        {learningLoading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="h-48 rounded-xl border border-border bg-muted/40 animate-pulse" />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {dailyItems.map((item) => (
              <motion.div
                key={item.id}
                whileHover={{ y: -2 }}
                transition={{ duration: EF_TIMING.micro, ease: EF_EASE }}
                data-testid="daily-cs-card"
                className="rounded-xl border border-border bg-card p-4 flex flex-col justify-between space-y-3 hover:border-primary/40 transition-colors"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <Badge variant="secondary" className="text-[10px]">
                      {LEARNING_LABELS[item.category] || item.category}
                    </Badge>
                    <BookOpen className="h-3.5 w-3.5 text-muted-foreground" />
                  </div>
                  <h3 className="font-semibold text-sm">{item.topic}</h3>
                  <p className="text-xs text-muted-foreground leading-relaxed">{item.explanation}</p>
                  <pre className="rounded-md bg-muted/60 border border-border/70 p-2.5 text-[11px] font-mono overflow-x-auto whitespace-pre-wrap">
                    {item.exampleCode}
                  </pre>
                </div>
                {item.learnMoreUrl && (
                  <a
                    href={item.learnMoreUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline pt-1"
                  >
                    Learn More <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </motion.div>
            ))}
          </div>
        )}
      </motion.section>
      </div>

      {/* 4. Latest AI and Cybersecurity Updates */}
      {aiCyberArticles.length > 0 && (
        <div className="w-full border-y border-border/50 bg-muted/20 py-16 lg:py-20">
        <motion.section
          id="ai-cyber"
          initial={{ opacity: 0, y: 18 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: "-60px" }}
          transition={{ duration: EF_TIMING.page, ease: EF_EASE }}
          className="max-w-7xl mx-auto px-5 sm:px-8 lg:px-12 space-y-6"
        >
          <div className="flex items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-primary text-xs font-semibold uppercase tracking-wider">
                <Cpu className="h-4 w-4" />
                <span>High-Growth Domains</span>
              </div>
              <h2 className="text-2xl font-bold tracking-tight">Latest AI &amp; Cybersecurity Updates</h2>
            </div>
            <Button size="sm" variant="outline" asChild>
              <Link href="/tech-updates">Explore All</Link>
            </Button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {aiCyberArticles.slice(0, 3).map((art) => (
              <TechNewsCard key={art.id} article={art} />
            ))}
          </div>
        </motion.section>
        </div>
      )}

      {/* 5. ExamForge Features */}
      <section id="features" className="max-w-7xl mx-auto px-5 sm:px-8 lg:px-12 py-16 lg:py-20 space-y-8">
        <div className="space-y-1.5">
          <h2 className="text-2xl sm:text-3xl font-bold tracking-tight">ExamForge Platform Capabilities</h2>
          <p className="text-sm text-muted-foreground">
            Built for university assessments, coding labs, and secure proctored examinations.
          </p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[
            { icon: Terminal, title: "Sandboxed Judge", desc: "Isolated execution for Python, C, C++, Java, JavaScript & SQL with line diagnostics." },
            { icon: ListChecks, title: "MCQ & Mixed Modes", desc: "Dedicated MCQ, coding-only, or multi-section timed assessments." },
            { icon: ShieldCheck, title: "AI Proctoring", desc: "Camera validation, tab/focus monitoring, and server-enforced violation limits." },
            { icon: BarChart3, title: "Instant Analytics", desc: "Cohort scoring, plagiarism review, CSV reports, and controlled result publication." },
          ].map((feat) => {
            const Icon = feat.icon;
            return (
              <div key={feat.title} className="rounded-xl border border-border bg-card p-5 space-y-2">
                <Icon className="h-5 w-5 text-primary" />
                <h3 className="font-semibold text-sm">{feat.title}</h3>
                <p className="text-xs text-muted-foreground leading-relaxed">{feat.desc}</p>
              </div>
            );
          })}
        </div>
      </section>

      {/* 6. Why Students Choose ExamForge – Reviews */}
      <div className="w-full border-y border-border/50 bg-muted/20 py-16 lg:py-20">
      <motion.section
        id="reviews"
        data-testid="reviews-section"
        initial={{ opacity: 0, y: 18 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, margin: "-60px" }}
        transition={{ duration: EF_TIMING.page, ease: EF_EASE }}
        className="max-w-7xl mx-auto px-5 sm:px-8 lg:px-12 space-y-6"
      >
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="space-y-1.5">
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight">Why Students Choose ExamForge</h2>
            <p className="text-sm text-muted-foreground">
              Designed to make online assessments more organized, accessible and effective.
            </p>
          </div>
          <Button size="sm" variant="outline" onClick={() => setShowReviewForm((v) => !v)}>
            {showReviewForm ? "Close Feedback Form" : "Submit Feedback"}
          </Button>
        </div>

        {showReviewForm && (
          <form onSubmit={submitFeedback} className="rounded-xl border border-border bg-card p-4 space-y-3 max-w-lg">
            <div className="text-xs font-semibold">Share Your Experience (Authenticated Students &amp; Teachers)</div>
            <div className="flex items-center gap-2 text-xs">
              <span>Rating:</span>
              {[1, 2, 3, 4, 5].map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setRating(r)}
                  className={`p-1 cursor-pointer ${r <= rating ? "text-amber-500" : "text-muted-foreground"}`}
                >
                  <Star className="h-4 w-4 fill-current" />
                </button>
              ))}
            </div>
            <Textarea
              rows={3}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              placeholder="Write your honest feedback (10-500 characters)..."
              required
            />
            {fbStatus && <p className="text-xs text-primary">{fbStatus}</p>}
            <div className="flex items-center justify-between">
              <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer">
                <input type="checkbox" checked={anonymous} onChange={(e) => setAnonymous(e.target.checked)} />
                <span>Post anonymously</span>
              </label>
              <Button type="submit" size="sm">Submit for Review</Button>
            </div>
          </form>
        )}

        {reportMsg && (
          <div className="text-xs text-muted-foreground">{reportMsg}</div>
        )}

        {reviews.length === 0 ? (
          <div className="rounded-xl border border-border bg-card p-6 text-center space-y-1.5" data-testid="reviews-empty-state">
            <p className="text-sm font-medium">Student &amp; Teacher Feedback Is Being Collected</p>
            <p className="text-xs text-muted-foreground">
              Only administrator-approved reviews from verified ExamForge students and faculty appear here.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {reviews.slice(0, 3).map((rev, idx) => (
                <motion.div
                  key={rev.id}
                  whileHover={{ y: -2 }}
                  transition={{ duration: EF_TIMING.micro, ease: EF_EASE }}
                  data-testid="approved-review-card"
                  className={`rounded-xl border bg-card p-5 flex flex-col justify-between space-y-3 ${
                    idx === reviewIdx ? "border-primary/40 shadow-sm" : "border-border"
                  }`}
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-0.5 text-amber-500">
                        {Array.from({ length: rev.rating }).map((_, si) => (
                          <Star key={si} className="h-3.5 w-3.5 fill-current" />
                        ))}
                      </div>
                      <Badge variant="outline" className="text-[10px]">
                        Verified {rev.role === "TEACHER" ? "Teacher" : "Student"}
                      </Badge>
                    </div>
                    <p className="text-xs text-foreground/90 leading-relaxed">&ldquo;{rev.comment}&rdquo;</p>
                  </div>
                  <div className="flex items-center justify-between pt-2 border-t border-border/60 text-[11px] text-muted-foreground">
                    <span className="font-medium text-foreground">{rev.displayName}</span>
                    <button
                      type="button"
                      onClick={() => handleReportReview(rev.id)}
                      className="inline-flex items-center gap-1 hover:text-destructive cursor-pointer"
                      title="Report inappropriate review"
                    >
                      <Flag className="h-3 w-3" /> Report
                    </button>
                  </div>
                </motion.div>
              ))}
            </div>
            {reviews.length > 1 && (
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Showing {Math.min(3, reviews.length)} of {totalApproved} approved review(s)</span>
                <div className="flex gap-1.5">
                  <Button size="icon" variant="outline" className="h-7 w-7" onClick={() => setReviewIdx((i) => (i - 1 + reviews.length) % reviews.length)}>
                    <ChevronLeft className="h-3.5 w-3.5" />
                  </Button>
                  <Button size="icon" variant="outline" className="h-7 w-7" onClick={() => setReviewIdx((i) => (i + 1) % reviews.length)}>
                    <ChevronRight className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}
      </motion.section>
      </div>

      {/* 6B. Feedback & Anomaly Reporting Section */}
      <section id="feedback-center" className="max-w-7xl mx-auto px-5 sm:px-8 lg:px-12 py-16 lg:py-20 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="space-y-1.5">
            <Badge variant="outline" className="text-[11px]">Community &amp; Support</Badge>
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight">Share Feedback or Report an Issue</h2>
            <p className="text-sm text-muted-foreground">
              Submit your experience for public review or privately report a bug, timer anomaly, or security concern.
            </p>
          </div>
          <Button size="sm" variant="outline" asChild>
            <Link href="/feedback">Open Dedicated Feedback Page</Link>
          </Button>
        </div>
        <FeedbackAndIssuePanel />
      </section>

      {/* 7. About ExamForge */}
      <section id="about" className="max-w-7xl mx-auto px-5 sm:px-8 lg:px-12 pb-16">
        <div className="rounded-xl border border-border bg-card/80 p-6 sm:p-8 grid md:grid-cols-12 gap-6 items-center">
          <div className="md:col-span-8 space-y-2">
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary">
              <Code2 className="h-4 w-4" />
              <span>About ExamForge</span>
            </div>
            <h2 className="text-xl font-bold tracking-tight">Engineered for Fair, Reliable Technical Assessments</h2>
            <p className="text-xs sm:text-sm text-muted-foreground leading-relaxed">
              ExamForge combines isolated multi-language code execution, authoritative server-side exam timers,
              and real-time proctoring with daily Computer Science intelligence so students learn continuously
              and institutions evaluate with confidence.
            </p>
          </div>
          <div className="md:col-span-4 flex md:justify-end">
            <Button asChild>
              <a href="#login-panel">Sign In to Portal</a>
            </Button>
          </div>
        </div>
      </section>
    </div>
  );
}
