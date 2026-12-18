"use client";

import React, { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { AlertTriangle, CheckCircle2, ImagePlus, Loader2, MessageSquareHeart, Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Label, Textarea } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { EF_EASE, EF_TIMING } from "@/components/motion-primitives";

const ISSUE_CATEGORIES = [
  "Login problem",
  "Exam scheduling problem",
  "Question display problem",
  "Coding compiler problem",
  "Submission problem",
  "Timer problem",
  "Image or document upload problem",
  "UI/UX problem",
  "Performance issue",
  "Security concern",
  "Other",
];

function readImageAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!["image/png", "image/jpeg", "image/webp", "image/gif"].includes(file.type)) {
      reject(new Error("Only PNG, JPG, WEBP, or GIF images are supported."));
      return;
    }
    if (file.size > 500 * 1024) {
      reject(new Error("Image must be 500 KB or smaller."));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Failed to read image."));
    reader.readAsDataURL(file);
  });
}

export function FeedbackAndIssuePanel({ defaultTab = "feedback" }: { defaultTab?: "feedback" | "issue" }) {
  // Option A: Share Feedback state
  const [fbName, setFbName] = useState("");
  const [fbRole, setFbRole] = useState<"STUDENT" | "TEACHER">("STUDENT");
  const [fbDept, setFbDept] = useState("CSE");
  const [fbYear, setFbYear] = useState("2");
  const [fbRating, setFbRating] = useState(5);
  const [fbTitle, setFbTitle] = useState("");
  const [fbComment, setFbComment] = useState("");
  const [fbAnon, setFbAnon] = useState(false);
  const [fbAttachment, setFbAttachment] = useState<string | null>(null);
  const [fbLoading, setFbLoading] = useState(false);
  const [fbError, setFbError] = useState("");
  const [fbSuccess, setFbSuccess] = useState("");

  // Option B: Report an Issue state
  const [issName, setIssName] = useState("");
  const [issContact, setIssContact] = useState("");
  const [issRole, setIssRole] = useState<"STUDENT" | "TEACHER" | "GUEST">("STUDENT");
  const [issCategory, setIssCategory] = useState(ISSUE_CATEGORIES[0]);
  const [issTitle, setIssTitle] = useState("");
  const [issDesc, setIssDesc] = useState("");
  const [issExpected, setIssExpected] = useState("");
  const [issActual, setIssActual] = useState("");
  const [issIncludeDevice, setIssIncludeDevice] = useState(false);
  const [issAttachment, setIssAttachment] = useState<string | null>(null);
  const [issLoading, setIssLoading] = useState(false);
  const [issError, setIssError] = useState("");
  const [issSuccess, setIssSuccess] = useState("");

  async function handleFbSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFbError("");
    setFbSuccess("");
    setFbLoading(true);
    try {
      const res = await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fullName: fbName.trim() || undefined,
          department: fbDept.trim() || undefined,
          yearOfStudy: fbRole === "STUDENT" ? Number(fbYear) || 1 : undefined,
          title: fbTitle.trim(),
          rating: fbRating,
          comment: fbComment.trim(),
          anonymous: fbAnon,
          attachmentUrl: fbAttachment,
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFbError(
          res.status === 401
            ? "Please sign in as a Student or Teacher to submit verified feedback."
            : d.error || "Unable to submit feedback."
        );
        return;
      }
      setFbSuccess(d.message || "Thank you! Your feedback has been submitted for administrator review.");
      setFbTitle("");
      setFbComment("");
      setFbAttachment(null);
    } finally {
      setFbLoading(false);
    }
  }

  async function handleIssueSubmit(e: React.FormEvent) {
    e.preventDefault();
    setIssError("");
    setIssSuccess("");
    setIssLoading(true);
    try {
      const browserInfo =
        issIncludeDevice && typeof navigator !== "undefined"
          ? `${navigator.userAgent.slice(0, 180)} | ${window.innerWidth}x${window.innerHeight}`
          : undefined;
      const res = await fetch("/api/issues", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reporterName: issName.trim() || undefined,
          contactInfo: issContact.trim() || undefined,
          role: issRole,
          category: issCategory,
          title: issTitle.trim(),
          description: issDesc.trim(),
          expectedBehavior: issExpected.trim() || undefined,
          actualBehavior: issActual.trim() || undefined,
          browserInfo,
          attachmentUrl: issAttachment,
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        setIssError(d.error || "Unable to submit issue report.");
        return;
      }
      setIssSuccess(d.message || "Issue report submitted securely. Our technical team will review it.");
      setIssTitle("");
      setIssDesc("");
      setIssExpected("");
      setIssActual("");
      setIssAttachment(null);
    } finally {
      setIssLoading(false);
    }
  }

  return (
    <div className="rounded-2xl border border-border bg-card p-6 sm:p-8 shadow-xs" data-testid="feedback-issue-panel">
      <Tabs defaultValue={defaultTab}>
        <TabsList className="grid w-full max-w-md grid-cols-2 mb-6">
          <TabsTrigger value="feedback" className="gap-1.5" data-testid="tab-share-feedback">
            <MessageSquareHeart className="h-4 w-4" />
            Share Feedback
          </TabsTrigger>
          <TabsTrigger value="issue" className="gap-1.5" data-testid="tab-report-issue">
            <AlertTriangle className="h-4 w-4" />
            Report an Issue
          </TabsTrigger>
        </TabsList>

        <TabsContent value="feedback">
          <form onSubmit={handleFbSubmit} className="space-y-4">
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <Label htmlFor="fb-name">Full Name</Label>
                <Input id="fb-name" value={fbName} onChange={(e) => setFbName(e.target.value)} placeholder="Your name" required={!fbAnon} />
              </div>
              <div>
                <Label htmlFor="fb-role">Role</Label>
                <select
                  id="fb-role"
                  value={fbRole}
                  onChange={(e) => setFbRole(e.target.value as "STUDENT" | "TEACHER")}
                  className="w-full h-9 rounded-md border border-input bg-background px-3 text-sm"
                >
                  <option value="STUDENT">Student</option>
                  <option value="TEACHER">Teacher</option>
                </select>
              </div>
              <div>
                <Label htmlFor="fb-dept">Department</Label>
                <Input id="fb-dept" value={fbDept} onChange={(e) => setFbDept(e.target.value)} placeholder="CSE, IT, ECE..." />
              </div>
              {fbRole === "STUDENT" && (
                <div>
                  <Label htmlFor="fb-year">Year of Study</Label>
                  <select
                    id="fb-year"
                    value={fbYear}
                    onChange={(e) => setFbYear(e.target.value)}
                    className="w-full h-9 rounded-md border border-input bg-background px-3 text-sm"
                  >
                    <option value="1">Year 1</option>
                    <option value="2">Year 2</option>
                    <option value="3">Year 3</option>
                    <option value="4">Year 4</option>
                  </select>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-1">
                <Label>Rating</Label>
                <div className="flex items-center gap-1">
                  {[1, 2, 3, 4, 5].map((star) => (
                    <motion.button
                      key={star}
                      type="button"
                      whileHover={{ scale: 1.15 }}
                      whileTap={{ scale: 0.92 }}
                      transition={{ duration: 0.12 }}
                      onClick={() => setFbRating(star)}
                      aria-label={`Rate ${star} stars`}
                      className={`p-1 cursor-pointer ${star <= fbRating ? "text-amber-500" : "text-muted-foreground"}`}
                    >
                      <Star className="h-5 w-5 fill-current" />
                    </motion.button>
                  ))}
                  <span className="text-xs text-muted-foreground ml-2">{fbRating}/5</span>
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer">
                <input type="checkbox" checked={fbAnon} onChange={(e) => setFbAnon(e.target.checked)} />
                <span>Display anonymously if approved</span>
              </label>
            </div>

            <div>
              <Label htmlFor="fb-title">Feedback Title</Label>
              <Input
                id="fb-title"
                value={fbTitle}
                onChange={(e) => setFbTitle(e.target.value)}
                placeholder="Summarize your experience"
                maxLength={140}
                required
              />
            </div>

            <div>
              <div className="flex items-center justify-between">
                <Label htmlFor="fb-comment">Detailed Feedback</Label>
                <span className="text-[11px] text-muted-foreground">{fbComment.length}/500</span>
              </div>
              <Textarea
                id="fb-comment"
                rows={4}
                maxLength={500}
                value={fbComment}
                onChange={(e) => setFbComment(e.target.value)}
                placeholder="Share what worked well or how ExamForge helped your assessments (min 10 characters)..."
                required
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <label className="inline-flex items-center gap-2 text-xs text-muted-foreground cursor-pointer border border-input rounded-md px-3 py-1.5 hover:bg-muted/40">
                <ImagePlus className="h-4 w-4" />
                <span>{fbAttachment ? "Image attached" : "Optional image (<=500 KB)"}</span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  className="sr-only"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    if (!f) return;
                    try {
                      setFbError("");
                      setFbAttachment(await readImageAsDataUrl(f));
                    } catch (err) {
                      setFbError(err instanceof Error ? err.message : "Invalid image");
                    }
                  }}
                />
              </label>
              <Button type="submit" disabled={fbLoading} data-testid="submit-feedback-btn">
                {fbLoading ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" /> Submitting...</> : "Submit Feedback"}
              </Button>
            </div>

            <AnimatePresence>
              {fbError && (
                <motion.p
                  initial={{ opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: EF_TIMING.interactive, ease: EF_EASE }}
                  className="text-xs text-destructive bg-destructive/10 border border-destructive/30 rounded p-2.5"
                >
                  {fbError}
                </motion.p>
              )}
              {fbSuccess && (
                <motion.p
                  data-testid="feedback-success-msg"
                  initial={{ opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: EF_TIMING.interactive, ease: EF_EASE }}
                  className="text-xs text-emerald-700 dark:text-emerald-300 bg-emerald-500/10 border border-emerald-500/30 rounded p-2.5 flex items-center gap-2"
                >
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span>{fbSuccess}</span>
                </motion.p>
              )}
            </AnimatePresence>
          </form>
        </TabsContent>

        <TabsContent value="issue">
          <form onSubmit={handleIssueSubmit} className="space-y-4">
            <div className="grid sm:grid-cols-3 gap-3">
              <div>
                <Label htmlFor="iss-name">Name (optional)</Label>
                <Input id="iss-name" value={issName} onChange={(e) => setIssName(e.target.value)} placeholder="Leave blank for anonymous" />
              </div>
              <div>
                <Label htmlFor="iss-contact">Contact Email (optional)</Label>
                <Input id="iss-contact" value={issContact} onChange={(e) => setIssContact(e.target.value)} placeholder="For follow-up if needed" />
              </div>
              <div>
                <Label htmlFor="iss-role">Role</Label>
                <select
                  id="iss-role"
                  value={issRole}
                  onChange={(e) => setIssRole(e.target.value as "STUDENT" | "TEACHER" | "GUEST")}
                  className="w-full h-9 rounded-md border border-input bg-background px-3 text-sm"
                >
                  <option value="STUDENT">Student</option>
                  <option value="TEACHER">Teacher</option>
                  <option value="GUEST">Visitor / Guest</option>
                </select>
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <Label htmlFor="iss-cat">Issue Category</Label>
                <select
                  id="iss-cat"
                  value={issCategory}
                  onChange={(e) => setIssCategory(e.target.value)}
                  className="w-full h-9 rounded-md border border-input bg-background px-3 text-sm"
                >
                  {ISSUE_CATEGORIES.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </div>
              <div>
                <Label htmlFor="iss-title">Issue Title</Label>
                <Input id="iss-title" value={issTitle} onChange={(e) => setIssTitle(e.target.value)} placeholder="Brief summary of the issue" required />
              </div>
            </div>

            <div>
              <Label htmlFor="iss-desc">Detailed Description</Label>
              <Textarea
                id="iss-desc"
                rows={3}
                value={issDesc}
                onChange={(e) => setIssDesc(e.target.value)}
                placeholder="Describe what happened. Do not include passwords or sensitive exam answers."
                required
              />
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <Label htmlFor="iss-expected">Expected Behavior</Label>
                <Textarea id="iss-expected" rows={2} value={issExpected} onChange={(e) => setIssExpected(e.target.value)} placeholder="What should have happened?" />
              </div>
              <div>
                <Label htmlFor="iss-actual">Actual Behavior</Label>
                <Textarea id="iss-actual" rows={2} value={issActual} onChange={(e) => setIssActual(e.target.value)} placeholder="What actually happened?" />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-4">
                <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer">
                  <input type="checkbox" checked={issIncludeDevice} onChange={(e) => setIssIncludeDevice(e.target.checked)} />
                  <span>Include browser &amp; viewport info to help diagnose (optional)</span>
                </label>
                <label className="inline-flex items-center gap-2 text-xs text-muted-foreground cursor-pointer border border-input rounded-md px-3 py-1.5 hover:bg-muted/40">
                  <ImagePlus className="h-4 w-4" />
                  <span>{issAttachment ? "Screenshot attached" : "Screenshot (<=500 KB)"}</span>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    className="sr-only"
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      if (!f) return;
                      try {
                        setIssError("");
                        setIssAttachment(await readImageAsDataUrl(f));
                      } catch (err) {
                        setIssError(err instanceof Error ? err.message : "Invalid screenshot");
                      }
                    }}
                  />
                </label>
              </div>
              <Button type="submit" disabled={issLoading} data-testid="submit-issue-btn">
                {issLoading ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" /> Submitting...</> : "Submit Issue Report"}
              </Button>
            </div>

            <AnimatePresence>
              {issError && (
                <motion.p
                  initial={{ opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  className="text-xs text-destructive bg-destructive/10 border border-destructive/30 rounded p-2.5"
                >
                  {issError}
                </motion.p>
              )}
              {issSuccess && (
                <motion.p
                  data-testid="issue-success-msg"
                  initial={{ opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  className="text-xs text-emerald-700 dark:text-emerald-300 bg-emerald-500/10 border border-emerald-500/30 rounded p-2.5 flex items-center gap-2"
                >
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span>{issSuccess}</span>
                </motion.p>
              )}
            </AnimatePresence>
          </form>
        </TabsContent>
      </Tabs>
    </div>
  );
}
