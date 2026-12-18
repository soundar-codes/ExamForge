"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input, Label, Textarea } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { RefreshCw, Star, EyeOff, Eye, Check, X, Bug } from "lucide-react";

interface NewsRow {
  id: string;
  title: string;
  sourceName: string;
  category: string;
  publishedAt: string;
  isHidden: boolean;
  isFeatured: boolean;
}

interface LearningRow {
  id: string;
  category: string;
  topic: string;
  explanation: string;
  isActive: boolean;
}

interface FeedbackRow {
  id: string;
  displayName: string;
  role: string;
  department?: string | null;
  yearOfStudy?: number | null;
  title?: string | null;
  rating: number;
  comment: string;
  attachmentUrl?: string | null;
  status: string;
  isFeatured: boolean;
  reportCount: number;
  createdAt: string;
}

interface IssueRow {
  id: string;
  reporterName?: string | null;
  contactInfo?: string | null;
  role: string;
  category: string;
  title: string;
  description: string;
  expectedBehavior?: string | null;
  actualBehavior?: string | null;
  browserInfo?: string | null;
  attachmentUrl?: string | null;
  status: string;
  adminNotes?: string | null;
  assignedAdminId?: string | null;
  createdAt: string;
  updatedAt: string;
}

export default function AdminContentPage() {
  const [news, setNews] = useState<NewsRow[]>([]);
  const [learning, setLearning] = useState<LearningRow[]>([]);
  const [feedback, setFeedback] = useState<FeedbackRow[]>([]);
  const [issues, setIssues] = useState<IssueRow[]>([]);
  const [admins, setAdmins] = useState<{ id: string; fullName: string }[]>([]);
  const [msg, setMsg] = useState("");
  const [refreshing, setRefreshing] = useState(false);

  // Feedback filters
  const [fbRoleFilter, setFbRoleFilter] = useState("ALL");
  const [fbRatingFilter, setFbRatingFilter] = useState("ALL");

  // Issue filters & notes drafts
  const [issueSearch, setIssueSearch] = useState("");
  const [issueCatFilter, setIssueCatFilter] = useState("ALL");
  const [notesDraft, setNotesDraft] = useState<Record<string, string>>({});

  // Daily CS Learning creation
  const [newCat, setNewCat] = useState("DSA");
  const [newTopic, setNewTopic] = useState("");
  const [newExp, setNewExp] = useState("");
  const [newCode, setNewCode] = useState("");

  const load = useCallback(async () => {
    const res = await fetch("/api/admin/content");
    if (res.ok) {
      const d = await res.json();
      setNews(d.news || []);
      setLearning(d.learning || []);
      setFeedback(d.feedback || []);
      setIssues(d.issues || []);
      setAdmins(d.admins || []);
      const draft: Record<string, string> = {};
      for (const iss of (d.issues || []) as IssueRow[]) {
        draft[iss.id] = iss.adminNotes || "";
      }
      setNotesDraft(draft);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function refreshFeeds() {
    setRefreshing(true);
    setMsg("");
    try {
      const res = await fetch("/api/tech-news/refresh", { method: "POST" });
      const d = await res.json();
      setMsg(res.ok ? `Refreshed RSS feeds: ${d.inserted} new, ${d.updated} updated.` : d.error || "Refresh failed");
      await load();
    } finally {
      setRefreshing(false);
    }
  }

  async function toggleNews(id: string, patch: { isHidden?: boolean; isFeatured?: boolean }) {
    await fetch(`/api/admin/content/news/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    await load();
  }

  async function moderateFeedback(id: string, patch: { status?: string; isFeatured?: boolean }) {
    setMsg("");
    const res = await fetch(`/api/admin/content/feedback/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    const d = await res.json();
    if (!res.ok) setMsg(d.error || "Moderation failed");
    await load();
  }

  async function updateIssue(id: string, patch: { status?: string; adminNotes?: string; assignedAdminId?: string | null }) {
    setMsg("");
    const res = await fetch(`/api/admin/content/issues/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    const d = await res.json();
    if (!res.ok) setMsg(d.error || "Failed to update issue");
    else setMsg("Issue updated.");
    await load();
  }

  async function addLearning(e: React.FormEvent) {
    e.preventDefault();
    setMsg("");
    const res = await fetch("/api/admin/content/learning", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ category: newCat, topic: newTopic, explanation: newExp, exampleCode: newCode }),
    });
    const d = await res.json();
    if (!res.ok) {
      setMsg(d.error || "Failed to add learning item");
      return;
    }
    setNewTopic("");
    setNewExp("");
    setNewCode("");
    setMsg("Added CS learning concept.");
    await load();
  }

  const filteredFeedback = feedback.filter((f) => {
    if (fbRoleFilter !== "ALL" && f.role !== fbRoleFilter) return false;
    if (fbRatingFilter !== "ALL" && f.rating !== Number(fbRatingFilter)) return false;
    return true;
  });

  const filteredIssues = issues.filter((iss) => {
    if (issueCatFilter !== "ALL" && iss.category !== issueCatFilter) return false;
    if (issueSearch.trim()) {
      const q = issueSearch.trim().toLowerCase();
      if (!`${iss.title} ${iss.description} ${iss.reporterName || ""}`.toLowerCase().includes(q)) return false;
    }
    return true;
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold">Content, Feedback &amp; Issue Management</h2>
          <p className="text-xs text-muted-foreground">
            Moderate student/teacher feedback, manage reported anomalies, and curate Daily Tech Intelligence.
          </p>
        </div>
        <Button size="sm" variant="outline" onClick={refreshFeeds} disabled={refreshing}>
          <RefreshCw className={`h-3.5 w-3.5 mr-1.5 ${refreshing ? "animate-spin" : ""}`} />
          Refresh Tech News
        </Button>
      </div>

      {msg && (
        <div className="rounded-md border border-border bg-muted/50 px-3 py-2 text-xs">{msg}</div>
      )}

      <Tabs defaultValue="feedback">
        <TabsList className="flex-wrap h-auto">
          <TabsTrigger value="feedback">Feedback Management ({feedback.length})</TabsTrigger>
          <TabsTrigger value="issues">Issue / Anomaly Management ({issues.length})</TabsTrigger>
          <TabsTrigger value="news">Tech News ({news.length})</TabsTrigger>
          <TabsTrigger value="learning">Daily CS Learning ({learning.length})</TabsTrigger>
        </TabsList>

        <TabsContent value="feedback">
          <Card>
            <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <CardTitle className="text-base">Feedback Management (Max 3 Featured on Homepage)</CardTitle>
              <div className="flex gap-2">
                <select className="h-8 rounded border border-input bg-background px-2 text-xs" value={fbRoleFilter} onChange={(e) => setFbRoleFilter(e.target.value)}>
                  <option value="ALL">All Roles</option>
                  <option value="STUDENT">Student</option>
                  <option value="TEACHER">Teacher</option>
                </select>
                <select className="h-8 rounded border border-input bg-background px-2 text-xs" value={fbRatingFilter} onChange={(e) => setFbRatingFilter(e.target.value)}>
                  <option value="ALL">All Ratings</option>
                  <option value="5">5 Stars</option>
                  <option value="4">4 Stars</option>
                  <option value="3">3 Stars</option>
                  <option value="2">2 Stars</option>
                  <option value="1">1 Star</option>
                </select>
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              {filteredFeedback.length === 0 ? (
                <p className="text-xs text-muted-foreground">No feedback matches the selected filters.</p>
              ) : (
                filteredFeedback.map((f) => (
                  <div
                    key={f.id}
                    data-testid={`admin-feedback-${f.id}`}
                    className="border border-border rounded-lg p-3.5 flex flex-col sm:flex-row sm:items-start justify-between gap-3"
                  >
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-semibold">{f.displayName}</span>
                        <Badge variant="outline">{f.role}</Badge>
                        {f.department && <Badge variant="outline">{f.department}</Badge>}
                        {f.yearOfStudy && <Badge variant="outline">Year {f.yearOfStudy}</Badge>}
                        <Badge variant={f.status === "APPROVED" ? "success" : f.status === "REJECTED" || f.status === "HIDDEN" ? "destructive" : "secondary"}>
                          {f.status}
                        </Badge>
                        {f.isFeatured && <Badge>Featured</Badge>}
                        {f.reportCount > 0 && <Badge variant="destructive">Reports: {f.reportCount}</Badge>}
                        <span className="text-amber-500">{"★".repeat(f.rating)}</span>
                      </div>
                      {f.title && <div className="text-xs font-semibold">{f.title}</div>}
                      <p className="text-xs text-muted-foreground">{f.comment}</p>
                      {f.attachmentUrl && (
                        /* eslint-disable-next-line @next/next/no-img-element */
                        <img src={f.attachmentUrl} alt="Feedback attachment" className="max-h-28 rounded border border-border mt-1" />
                      )}
                    </div>
                    <div className="flex flex-wrap gap-1.5 shrink-0">
                      <Button size="sm" variant="outline" onClick={() => moderateFeedback(f.id, { status: "APPROVED" })}>
                        <Check className="h-3.5 w-3.5 mr-1" /> Approve
                      </Button>
                      <Button
                        size="sm"
                        variant={f.isFeatured ? "default" : "outline"}
                        disabled={f.status !== "APPROVED"}
                        onClick={() => moderateFeedback(f.id, { isFeatured: !f.isFeatured })}
                      >
                        <Star className="h-3.5 w-3.5 mr-1" /> {f.isFeatured ? "Unfeature" : "Feature"}
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => moderateFeedback(f.id, { status: "HIDDEN" })}>
                        <EyeOff className="h-3.5 w-3.5 mr-1" /> Hide
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => moderateFeedback(f.id, { status: "REJECTED" })}>
                        <X className="h-3.5 w-3.5 mr-1" /> Reject
                      </Button>
                    </div>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="issues">
          <Card>
            <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <CardTitle className="text-base flex items-center gap-2">
                <Bug className="h-4 w-4 text-primary" />
                Issue / Anomaly Management
              </CardTitle>
              <div className="flex flex-wrap gap-2">
                <Input
                  value={issueSearch}
                  onChange={(e) => setIssueSearch(e.target.value)}
                  placeholder="Search issues..."
                  className="h-8 text-xs w-48"
                />
                <select className="h-8 rounded border border-input bg-background px-2 text-xs" value={issueCatFilter} onChange={(e) => setIssueCatFilter(e.target.value)}>
                  <option value="ALL">All Categories</option>
                  {[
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
                  ].map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              {filteredIssues.length === 0 ? (
                <p className="text-xs text-muted-foreground">No issue reports found.</p>
              ) : (
                filteredIssues.map((iss) => (
                  <div key={iss.id} data-testid={`admin-issue-${iss.id}`} className="border border-border rounded-lg p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <Badge variant="outline">{iss.category}</Badge>
                        <Badge variant={iss.status === "RESOLVED" || iss.status === "CLOSED" ? "success" : iss.status === "NEW" ? "destructive" : "secondary"}>
                          {iss.status}
                        </Badge>
                        <span className="font-semibold text-sm">{iss.title}</span>
                      </div>
                      <span className="text-[11px] text-muted-foreground">
                        {new Date(iss.createdAt).toLocaleString()} • {iss.role}
                        {iss.reporterName ? ` (${iss.reporterName})` : ""}
                      </span>
                    </div>
                    <p className="text-xs text-foreground/90 whitespace-pre-wrap">{iss.description}</p>
                    {(iss.expectedBehavior || iss.actualBehavior) && (
                      <div className="grid sm:grid-cols-2 gap-2 text-xs bg-muted/40 p-2.5 rounded border border-border/60">
                        <div><strong>Expected:</strong> {iss.expectedBehavior || "—"}</div>
                        <div><strong>Actual:</strong> {iss.actualBehavior || "—"}</div>
                      </div>
                    )}
                    {iss.contactInfo && (
                      <div className="text-[11px] text-muted-foreground">Contact: {iss.contactInfo}</div>
                    )}
                    {iss.browserInfo && (
                      <div className="text-[11px] text-muted-foreground font-mono">Device/Browser: {iss.browserInfo}</div>
                    )}
                    {iss.attachmentUrl && (
                      /* eslint-disable-next-line @next/next/no-img-element */
                      <img src={iss.attachmentUrl} alt="Issue screenshot" className="max-h-36 rounded border border-border" />
                    )}
                    <div className="grid sm:grid-cols-12 gap-2 pt-2 border-t border-border/60 items-end">
                      <div className="sm:col-span-3">
                        <Label className="text-[11px]">Status</Label>
                        <select
                          className="w-full h-8 rounded border border-input bg-background px-2 text-xs"
                          value={iss.status}
                          onChange={(e) => updateIssue(iss.id, { status: e.target.value })}
                        >
                          <option value="NEW">New</option>
                          <option value="UNDER_REVIEW">Under Review</option>
                          <option value="IN_PROGRESS">In Progress</option>
                          <option value="RESOLVED">Resolved</option>
                          <option value="CLOSED">Closed</option>
                        </select>
                      </div>
                      <div className="sm:col-span-3">
                        <Label className="text-[11px]">Assigned Admin</Label>
                        <select
                          className="w-full h-8 rounded border border-input bg-background px-2 text-xs"
                          value={iss.assignedAdminId || ""}
                          onChange={(e) => updateIssue(iss.id, { assignedAdminId: e.target.value || null })}
                        >
                          <option value="">Unassigned</option>
                          {admins.map((a) => (
                            <option key={a.id} value={a.id}>{a.fullName}</option>
                          ))}
                        </select>
                      </div>
                      <div className="sm:col-span-4">
                        <Label className="text-[11px]">Internal Admin Notes</Label>
                        <Input
                          className="h-8 text-xs"
                          value={notesDraft[iss.id] ?? ""}
                          onChange={(e) => setNotesDraft((p) => ({ ...p, [iss.id]: e.target.value }))}
                          placeholder="Internal investigation notes..."
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <Button
                          size="sm"
                          className="w-full h-8"
                          onClick={() => updateIssue(iss.id, { adminNotes: notesDraft[iss.id] ?? "" })}
                        >
                          Save Note
                        </Button>
                      </div>
                    </div>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="news">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Imported Tech News Articles</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              {news.map((n) => (
                <div key={n.id} className="border border-border rounded-lg p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                  <div className="space-y-0.5">
                    <div className="font-semibold">{n.title}</div>
                    <div className="text-muted-foreground">
                      {n.sourceName} • {n.category} • {new Date(n.publishedAt).toLocaleDateString()}
                    </div>
                  </div>
                  <div className="flex gap-1.5 shrink-0">
                    <Button size="sm" variant={n.isFeatured ? "default" : "outline"} onClick={() => toggleNews(n.id, { isFeatured: !n.isFeatured })}>
                      <Star className="h-3.5 w-3.5 mr-1" /> {n.isFeatured ? "Featured" : "Feature"}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => toggleNews(n.id, { isHidden: !n.isHidden })}>
                      {n.isHidden ? <><Eye className="h-3.5 w-3.5 mr-1" /> Show</> : <><EyeOff className="h-3.5 w-3.5 mr-1" /> Hide</>}
                    </Button>
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="learning">
          <div className="grid lg:grid-cols-2 gap-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Add Daily CS Learning Concept</CardTitle>
              </CardHeader>
              <CardContent>
                <form onSubmit={addLearning} className="space-y-3 text-xs">
                  <div>
                    <Label>Category</Label>
                    <select className="w-full h-9 rounded border border-input bg-background px-2" value={newCat} onChange={(e) => setNewCat(e.target.value)}>
                      <option value="DSA">DSA</option>
                      <option value="SQL_DBMS">SQL / DBMS</option>
                      <option value="OS">Operating Systems</option>
                      <option value="NETWORKS">Computer Networks</option>
                      <option value="PROGRAMMING">Programming Tip</option>
                      <option value="CYBERSECURITY">Cybersecurity</option>
                      <option value="INTERVIEW">Interview Question</option>
                    </select>
                  </div>
                  <div>
                    <Label>Topic</Label>
                    <Input value={newTopic} onChange={(e) => setNewTopic(e.target.value)} required />
                  </div>
                  <div>
                    <Label>Explanation</Label>
                    <Textarea rows={3} value={newExp} onChange={(e) => setNewExp(e.target.value)} required />
                  </div>
                  <div>
                    <Label>Practical Example</Label>
                    <Textarea rows={3} className="font-mono text-xs" value={newCode} onChange={(e) => setNewCode(e.target.value)} required />
                  </div>
                  <Button type="submit" size="sm">Add Concept</Button>
                </form>
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Curated Concepts ({learning.length})</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 max-h-96 overflow-y-auto">
                {learning.map((l) => (
                  <div key={l.id} className="border border-border rounded p-2.5 text-xs flex items-center justify-between gap-2">
                    <div>
                      <Badge variant="outline" className="mr-1.5">{l.category}</Badge>
                      <span className="font-semibold">{l.topic}</span>
                    </div>
                    <Badge variant={l.isActive ? "success" : "secondary"}>{l.isActive ? "Active" : "Inactive"}</Badge>
                  </div>
                ))}
              </CardContent>
            </Card>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}
