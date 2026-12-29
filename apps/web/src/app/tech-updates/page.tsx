"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { MotionConfig } from "framer-motion";
import { ArrowLeft, RefreshCw, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ThemeToggle } from "@/components/theme-toggle";
import { ExamForgeLogo } from "@/components/examforge-logo";
import { InteractiveAmbientBackground } from "@/components/motion-primitives";
import { TechNewsCard, type TechNewsItem } from "@/components/tech-news-card";

export default function TechUpdatesPage() {
  const [articles, setArticles] = useState<TechNewsItem[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [selectedCategory, setSelectedCategory] = useState("ALL");
  const [search, setSearch] = useState("");
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [degraded, setDegraded] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ limit: "60" });
      if (selectedCategory !== "ALL") qs.set("category", selectedCategory);
      if (search.trim()) qs.set("q", search.trim());
      const res = await fetch(`/api/tech-news?${qs.toString()}`);
      if (res.ok) {
        const d = await res.json();
        setArticles(d.articles || []);
        setCategories(d.categories || []);
        setLastUpdated(d.lastUpdated || null);
        setDegraded(Boolean(d.degraded));
      }
    } catch {
      setDegraded(true);
    } finally {
      setLoading(false);
    }
  }, [selectedCategory, search]);

  useEffect(() => {
    let lastCheck = Date.now();
    const refresh = () => {
      if (document.visibilityState === "visible" && Date.now() - lastCheck >= 15 * 60_000) {
        lastCheck = Date.now();
        void load();
      }
    };
    const timer = setInterval(refresh, 60_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [load]);

  useEffect(() => {
    const t = setTimeout(load, 200);
    return () => clearTimeout(t);
  }, [load]);

  async function handleRefresh() {
    setRefreshing(true);
    try {
      await fetch("/api/tech-news/refresh", { method: "POST" });
      await load();
    } finally {
      setRefreshing(false);
    }
  }

  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-screen bg-background text-foreground flex flex-col">
        <InteractiveAmbientBackground />
        <header className="sticky top-0 z-30 border-b border-border bg-background/90 backdrop-blur-md">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <Link href="/login">
                <ExamForgeLogo size={28} />
              </Link>
              <span className="text-xs text-muted-foreground hidden sm:inline">Daily Tech Intelligence</span>
            </div>
            <div className="flex items-center gap-2">
              <ThemeToggle />
              <Button size="sm" variant="outline" asChild>
                <Link href="/login">
                  <ArrowLeft className="h-3.5 w-3.5 mr-1" />
                  Back to Login
                </Link>
              </Button>
            </div>
          </div>
        </header>

        <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-8 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div>
              <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">Daily Tech Intelligence Archive</h1>
              <p className="text-sm text-muted-foreground mt-1">
                Curated engineering updates from official developer &amp; research blogs.
                {lastUpdated && (
                  <span className="ml-2 text-xs">
                    Last updated: {new Date(lastUpdated).toLocaleString()}
                  </span>
                )}
              </p>
            </div>
            <Button size="sm" variant="outline" onClick={handleRefresh} disabled={refreshing}>
              <RefreshCw className={`h-3.5 w-3.5 mr-1.5 ${refreshing ? "animate-spin" : ""}`} />
              {refreshing ? "Refreshing..." : "Refresh Feeds"}
            </Button>
          </div>

          {degraded && (
            <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-700 dark:text-amber-300">
              Showing cached engineering articles. One or more upstream RSS feeds could not be reached right now.
            </div>
          )}

          <div className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="h-4 w-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search AI, Cybersecurity, Cloud, GitHub, SQL..."
                className="pl-9"
              />
            </div>
            <select
              value={selectedCategory}
              onChange={(e) => setSelectedCategory(e.target.value)}
              className="h-9 rounded-md border border-input bg-background px-3 text-xs sm:w-72"
            >
              <option value="ALL">All Categories</option>
              {categories.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </div>

          {loading ? (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="h-80 rounded-xl border border-border bg-muted/40 animate-pulse" />
              ))}
            </div>
          ) : articles.length === 0 ? (
            <div className="rounded-xl border border-border p-10 text-center text-sm text-muted-foreground">
              No matching articles found. Try clearing the search filter or refreshing feeds.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {articles.map((a) => (
                <TechNewsCard key={a.id} article={a} featured={a.isFeatured} />
              ))}
            </div>
          )}
        </main>
      </div>
    </MotionConfig>
  );
}
