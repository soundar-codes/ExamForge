"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AnimatePresence, motion, MotionConfig } from "framer-motion";
import {
  BarChart3,
  Check,
  CheckCircle2,
  Code2,
  Eye,
  EyeOff,
  KeyRound,
  ListChecks,
  Loader2,
  Lock,
  Mail,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ThemeToggle } from "@/components/theme-toggle";
import { ExamForgeLogo } from "@/components/examforge-logo";
import { LandingContentSections } from "@/components/landing-sections";
import { AuthAuroraBackground } from "@/components/auth-aurora-background";
import { AuthMotivationalBanner } from "@/components/auth-motivational-banner";
import {
  EF_EASE,
  EF_TIMING,
  FloatingField,
  cardReveal,
  staggerContainer,
  staggerItem,
} from "@/components/motion-primitives";

const OAUTH_MESSAGES: Record<string, string> = {
  google_not_configured: "Google Sign-In is currently under development. Please use your regular login credentials or contact your administrator.",
  google_invalid_state: "Google Sign-In is unavailable right now. Please sign in with your credentials.",
  google_token_failed: "Google Sign-In is unavailable right now. Please sign in with your credentials.",
  google_unverified_email: "Google Sign-In requires a verified institutional email.",
  google_link_required: "An existing password account uses this email. Sign in with your application password instead.",
  google_auth_failed: "Google Sign-In is unavailable right now. Please sign in with your credentials.",
  account_disabled: "Account not authorized. Contact your administrator.",
};

const REMEMBER_EMAIL_KEY = "examforge_remember_email";

function mapLoginError(status: number, serverError?: string, isAccessCode = false): string {
  if (status >= 500) return "Service temporarily unavailable. Please try again.";
  if (status === 403) return "Account not authorized. Contact your administrator.";
  if (status === 401) return isAccessCode ? "Invalid exam access code." : "Invalid email or password.";
  if (status === 429) return "Too many login attempts. Please wait a moment and try again.";
  if (serverError && !/prisma|stack|sql|internal/i.test(serverError)) return serverError;
  return isAccessCode ? "Invalid exam access code." : "Invalid email or password.";
}

const FEATURES = [
  {
    icon: Code2,
    title: "Coding Assessments",
    desc: "Sandboxed C++, Java, Python, C, JS & SQL evaluation",
  },
  {
    icon: ListChecks,
    title: "MCQ & Online Exams",
    desc: "Dedicated MCQ & mixed tests with auto-grading",
  },
  {
    icon: ShieldCheck,
    title: "Secure Online Examinations",
    desc: "Live exam monitoring, camera validation & strict security",
  },
  {
    icon: BarChart3,
    title: "Analytics & Management",
    desc: "Real-time dashboards, teacher controls & reporting",
  },
];

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(false);
  const [accessCode, setAccessCode] = useState("");
  const [activeTab, setActiveTab] = useState<"credentials" | "code">("credentials");
  const [error, setError] = useState("");
  const [errorKey, setErrorKey] = useState(0);
  const [loading, setLoading] = useState(false);
  const [authSuccess, setAuthSuccess] = useState<{ fullName: string; role: string } | null>(null);
  const [comingSoonType, setComingSoonType] = useState<"google" | "bot" | null>(null);
  const [contactNotice, setContactNotice] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    const errParam = new URLSearchParams(window.location.search).get("error");
    if (errParam) {
      setError(OAUTH_MESSAGES[errParam] || "Unable to complete sign-in. Please use your regular credentials.");
      setErrorKey((k) => k + 1);
    }
    try {
      const saved = localStorage.getItem(REMEMBER_EMAIL_KEY);
      if (saved) {
        setEmail(saved);
        setRememberMe(true);
      }
    } catch {}
  }, []);

  function completeLoginRedirect(user: { fullName?: string; role: string; mustChangePassword?: boolean }) {
    setAuthSuccess({ fullName: user.fullName || "User", role: user.role });
    const dest = user.mustChangePassword
      ? "/change-password"
      : user.role === "ADMIN"
      ? "/admin"
      : user.role === "TEACHER"
      ? "/teacher"
      : "/student";
    setTimeout(() => {
      router.push(dest);
      router.refresh();
    }, 280);
  }

  async function submitCredentials(e: React.FormEvent) {
    e.preventDefault();
    if (loading || authSuccess) return;
    setError("");
    setLoading(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(mapLoginError(res.status, data.error, false));
        setErrorKey((k) => k + 1);
        return;
      }
      try {
        if (rememberMe) localStorage.setItem(REMEMBER_EMAIL_KEY, email);
        else localStorage.removeItem(REMEMBER_EMAIL_KEY);
      } catch {}

      completeLoginRedirect(data.user);
    } catch {
      setError("Unable to connect. Check your internet connection.");
      setErrorKey((k) => k + 1);
    } finally {
      setLoading(false);
    }
  }

  async function submitAccessCode(e: React.FormEvent) {
    e.preventDefault();
    if (loading || authSuccess) return;
    setError("");
    setLoading(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accessCode }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(mapLoginError(res.status, data.error, true));
        setErrorKey((k) => k + 1);
        return;
      }
      completeLoginRedirect(data.user);
    } catch {
      setError("Unable to connect. Check your internet connection.");
      setErrorKey((k) => k + 1);
    } finally {
      setLoading(false);
    }
  }

  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-screen flex flex-col bg-background text-foreground relative isolate overflow-x-hidden">
        <AuthAuroraBackground />

        {/* Sticky Responsive Navigation */}
        <motion.header
          initial={{ opacity: 0, y: -8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: EF_TIMING.page, ease: EF_EASE }}
          className={`sticky top-0 z-30 w-full border-b transition-colors duration-200 ${
            scrolled
              ? "border-border bg-background/95 backdrop-blur-md shadow-xs"
              : "border-border/50 bg-background/75 backdrop-blur-sm"
          }`}
        >
          <div className="w-full max-w-7xl mx-auto px-5 sm:px-8 lg:px-12 h-16 flex items-center justify-between gap-6">
            <a href="#hero" className="shrink-0">
              <ExamForgeLogo size={34} subtitle="Online Examination Platform" />
            </a>
            <nav className="hidden lg:flex items-center gap-7 text-sm font-medium text-muted-foreground" data-testid="landing-sticky-nav">
              <a href="#hero" className="hover:text-foreground transition-colors">Home</a>
              <a href="#tech-intelligence" className="hover:text-foreground transition-colors">Tech Updates</a>
              <a href="#daily-cs" className="hover:text-foreground transition-colors">Daily CS</a>
              <a href="#features" className="hover:text-foreground transition-colors">Features</a>
              <a href="#reviews" className="hover:text-foreground transition-colors">Reviews</a>
              <a href="#feedback-center" className="hover:text-foreground transition-colors">Feedback</a>
            </nav>
            <div className="flex items-center gap-2.5 shrink-0">
              <ThemeToggle />
              <Button size="sm" asChild className="hidden sm:inline-flex">
                <a href="#login-panel">Login</a>
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="lg:hidden"
                onClick={() => setMobileNavOpen((v) => !v)}
                aria-label="Toggle navigation menu"
              >
                {mobileNavOpen ? "Close" : "Menu"}
              </Button>
            </div>
          </div>
          {mobileNavOpen && (
            <div className="lg:hidden border-t border-border bg-background px-5 py-3 flex flex-wrap gap-4 text-xs font-medium">
              <a href="#hero" onClick={() => setMobileNavOpen(false)}>Home</a>
              <a href="#tech-intelligence" onClick={() => setMobileNavOpen(false)}>Tech Updates</a>
              <a href="#daily-cs" onClick={() => setMobileNavOpen(false)}>Daily CS</a>
              <a href="#features" onClick={() => setMobileNavOpen(false)}>Features</a>
              <a href="#reviews" onClick={() => setMobileNavOpen(false)}>Reviews</a>
              <a href="#feedback-center" onClick={() => setMobileNavOpen(false)}>Feedback</a>
              <a href="#login-panel" onClick={() => setMobileNavOpen(false)} className="text-primary font-semibold">Login</a>
            </div>
          )}
        </motion.header>

        {/* Full-Width Hero & Login Section */}
        <main id="hero" className="relative z-10 w-full max-w-7xl mx-auto px-5 sm:px-8 lg:px-12 py-12 lg:py-20 flex items-center">
          <motion.div
            animate={authSuccess ? { opacity: 0.25, scale: 0.99 } : { opacity: 1, scale: 1 }}
            transition={{ duration: 0.28, ease: EF_EASE }}
            className="w-full grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-14 items-center"
          >
            {/* Left Branding Section */}
            <motion.section
              variants={staggerContainer}
              initial="hidden"
              animate="visible"
              className="lg:col-span-7 space-y-8"
            >
              <motion.div variants={staggerItem} className="space-y-4">
                <Badge variant="secondary" className="gap-1.5 px-3 py-1 text-xs font-medium">
                  <Sparkles className="h-3.5 w-3.5 text-primary" />
                  Smart Examination &amp; Assessment Platform
                </Badge>
                <h1 className="text-4xl sm:text-5xl xl:text-6xl font-extrabold tracking-tight leading-[1.08]">
                  Build Skills. Prove Mastery.{" "}
                  <span className="text-primary">ExamForge.</span>
                </h1>
                <p className="text-base sm:text-lg text-muted-foreground leading-relaxed max-w-2xl">
                  Conduct proctored coding assessments, MCQ tests, and technical evaluations at scale — paired with daily Computer Science intelligence for engineering students.
                </p>
                <AuthMotivationalBanner />
              </motion.div>

              <motion.div variants={staggerItem} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {FEATURES.map((f) => {
                  const Icon = f.icon;
                  return (
                    <motion.div
                      key={f.title}
                      whileHover={{ y: -2 }}
                      transition={{ duration: EF_TIMING.micro, ease: EF_EASE }}
                      className="rounded-xl border border-border bg-card/85 p-4 flex items-start gap-3.5 transition-colors hover:border-primary/40 hover:shadow-sm"
                    >
                      <Icon className="h-5 w-5 text-primary shrink-0 mt-0.5" />
                      <div>
                        <div className="text-sm font-semibold">{f.title}</div>
                        <div className="text-xs text-muted-foreground mt-0.5 leading-relaxed">{f.desc}</div>
                      </div>
                    </motion.div>
                  );
                })}
              </motion.div>
            </motion.section>

            {/* Right Login Card */}
            <motion.section
              id="login-panel"
              variants={cardReveal}
              initial="hidden"
              animate="visible"
              className="lg:col-span-5 flex justify-center lg:justify-end"
            >
              <div className="w-full max-w-md rounded-2xl p-[1px] bg-gradient-to-br from-indigo-500/45 via-violet-500/25 to-cyan-400/45 shadow-xl shadow-indigo-950/15">
              <Card className="w-full rounded-[15px] shadow-none border-0 bg-card/90 dark:bg-slate-950/80 backdrop-blur-md overflow-hidden">
                <CardHeader className="text-center space-y-1 pb-4">
                  <CardTitle className="text-xl font-bold">Sign in to ExamForge</CardTitle>
                  <CardDescription>Access your Admin, Teacher, or Student portal</CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      className="w-full justify-center gap-2"
                      data-testid="continue-google-btn"
                      onClick={() => {
                        setComingSoonType("google");
                        setContactNotice(false);
                      }}
                    >
                      <svg className="h-4 w-4" viewBox="0 0 24 24" aria-hidden="true">
                        <path
                          fill="currentColor"
                          d="M21.35 11.1h-9.17v2.73h6.51c-.33 3.81-3.5 5.44-6.5 5.44C8.36 19.27 5 16.25 5 12c0-4.1 3.2-7.27 7.2-7.27 3.09 0 4.9 1.97 4.9 1.97L19 4.72S16.56 2 12.1 2C6.42 2 2.03 6.8 2.03 12c0 5.05 4.13 10 10.22 10 5.35 0 9.25-3.67 9.25-9.09 0-1.15-.15-1.81-.15-1.81Z"
                        />
                      </svg>
                      Continue with Google
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      className="w-full justify-center gap-2"
                      data-testid="bot-login-btn"
                      onClick={() => {
                        setComingSoonType("bot");
                        setContactNotice(false);
                      }}
                    >
                      <Sparkles className="h-4 w-4" />
                      Bot Login
                    </Button>
                  </div>

                  <AnimatePresence>
                    {comingSoonType && (
                      <motion.div
                        key="coming-soon"
                        initial={{ opacity: 0, y: -6, scale: 0.98 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: -4, scale: 0.98 }}
                        transition={{ duration: EF_TIMING.interactive, ease: EF_EASE }}
                        role="dialog"
                        aria-label="Coming Soon"
                        data-testid="google-coming-soon-panel"
                        className="rounded-lg border border-primary/30 bg-primary/5 p-3.5 text-xs space-y-2.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="font-semibold text-sm text-foreground">
                              {comingSoonType === "bot" ? "Bot Login – Coming Soon" : "Google Sign-In – Coming Soon"}
                            </span>
                            <Badge variant="secondary">Coming Soon</Badge>
                          </div>
                          <button
                            type="button"
                            aria-label="Close Coming Soon"
                            onClick={() => setComingSoonType(null)}
                            className="text-muted-foreground hover:text-foreground transition-colors"
                          >
                            <X className="h-4 w-4" />
                          </button>
                        </div>
                        <p className="text-muted-foreground leading-relaxed">
                          {comingSoonType === "bot"
                            ? "Automated bot login is currently under development. Please use your regular login credentials or contact your administrator for assistance."
                            : "Google login is currently under development. Please use your regular login credentials or contact your administrator for assistance."}
                        </p>
                        {contactNotice && (
                          <p className="text-foreground bg-background border border-border rounded p-2 flex items-center gap-1.5">
                            <CheckCircle2 className="h-3.5 w-3.5 text-primary shrink-0" />
                            Administrator contact: <span className="font-mono">admin@kitcbe.com</span>
                          </p>
                        )}
                        <div className="flex flex-wrap gap-2 justify-end">
                          <Button type="button" size="sm" variant="outline" onClick={() => setContactNotice(true)}>
                            Contact Administrator
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            data-testid="close-coming-soon-btn"
                            onClick={() => setComingSoonType(null)}
                          >
                            Close
                          </Button>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>

                  <div className="relative flex items-center py-1">
                    <div className="flex-grow border-t border-border" />
                    <span className="shrink mx-3 text-xs text-muted-foreground">or sign in with credentials</span>
                    <div className="flex-grow border-t border-border" />
                  </div>

                  <Tabs
                    value={activeTab}
                    onValueChange={(v) => {
                      setActiveTab(v as "credentials" | "code");
                      setError("");
                    }}
                  >
                    <TabsList className="grid w-full grid-cols-2">
                      <TabsTrigger value="credentials">Email &amp; Password</TabsTrigger>
                      <TabsTrigger value="code">Exam Access Code</TabsTrigger>
                    </TabsList>

                    <TabsContent value="credentials">
                      <motion.form
                        key="tab-credentials"
                        initial={{ opacity: 0, y: 4 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: EF_TIMING.interactive, ease: EF_EASE }}
                        onSubmit={submitCredentials}
                        className="space-y-3.5 pt-2"
                      >
                        <FloatingField
                          id="email"
                          type="email"
                          label="Email Address"
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          icon={<Mail className="h-4 w-4" />}
                          autoComplete="email"
                          required
                          disabled={loading || Boolean(authSuccess)}
                        />

                        <div className="space-y-1.5">
                          <FloatingField
                            id="password"
                            type={showPassword ? "text" : "password"}
                            label="Password"
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            icon={<Lock className="h-4 w-4" />}
                            autoComplete="current-password"
                            required
                            disabled={loading || Boolean(authSuccess)}
                            rightSlot={
                              <button
                                type="button"
                                aria-label={showPassword ? "Hide password" : "Show password"}
                                data-testid="toggle-password-visibility"
                                onClick={() => setShowPassword((v) => !v)}
                                className="p-1 rounded text-muted-foreground hover:text-foreground transition-colors"
                              >
                                <AnimatePresence mode="wait" initial={false}>
                                  <motion.span
                                    key={showPassword ? "hide" : "show"}
                                    initial={{ opacity: 0, scale: 0.8 }}
                                    animate={{ opacity: 1, scale: 1 }}
                                    exit={{ opacity: 0, scale: 0.8 }}
                                    transition={{ duration: 0.14 }}
                                    className="block"
                                  >
                                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                                  </motion.span>
                                </AnimatePresence>
                              </button>
                            }
                          />
                          <div className="flex items-center justify-between pt-0.5">
                            <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer select-none group">
                              <span
                                className={`flex h-4 w-4 items-center justify-center rounded border transition-all duration-150 ${
                                  rememberMe
                                    ? "bg-primary border-primary text-primary-foreground"
                                    : "border-input bg-background group-hover:border-primary/50"
                                }`}
                              >
                                <input
                                  type="checkbox"
                                  checked={rememberMe}
                                  onChange={(e) => setRememberMe(e.target.checked)}
                                  className="sr-only"
                                />
                                {rememberMe && <Check className="h-3 w-3" />}
                              </span>
                              <span>Remember my email</span>
                            </label>
                            <Link
                              href="/forgot-password"
                              className="text-xs font-medium text-primary hover:underline transition-opacity"
                            >
                              Forgot password?
                            </Link>
                          </div>
                        </div>

                        <AnimatePresence mode="wait">
                          {error && (
                            <motion.p
                              key={errorKey}
                              initial={{ opacity: 0, x: -6 }}
                              animate={{ opacity: 1, x: [0, -4, 4, -2, 0] }}
                              exit={{ opacity: 0, y: -4 }}
                              transition={{ duration: 0.28 }}
                              className="text-xs text-destructive bg-destructive/10 border border-destructive/30 rounded-md p-2.5"
                              data-testid="login-error-msg"
                            >
                              {error}
                            </motion.p>
                          )}
                        </AnimatePresence>

                        <motion.div whileHover={!loading && !authSuccess ? { y: -1 } : undefined} whileTap={{ scale: 0.985 }}>
                          <Button
                            type="submit"
                            className="w-full h-11 relative overflow-hidden group"
                            disabled={loading || Boolean(authSuccess)}
                          >
                            <span className="relative z-10 flex items-center justify-center gap-2">
                              {authSuccess ? (
                                <>
                                  <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                                  <span>Welcome, {authSuccess.fullName}</span>
                                </>
                              ) : loading ? (
                                <>
                                  <Loader2 className="h-4 w-4 animate-spin" />
                                  <span>Signing in...</span>
                                </>
                              ) : (
                                <span>Sign In</span>
                              )}
                            </span>
                          </Button>
                        </motion.div>
                      </motion.form>
                    </TabsContent>

                    <TabsContent value="code">
                      <motion.form
                        key="tab-code"
                        initial={{ opacity: 0, y: 4 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: EF_TIMING.interactive, ease: EF_EASE }}
                        onSubmit={submitAccessCode}
                        className="space-y-3.5 pt-2"
                      >
                        <FloatingField
                          id="accessCode"
                          label="Exam Access Code"
                          value={accessCode}
                          onChange={(e) => setAccessCode(e.target.value)}
                          icon={<KeyRound className="h-4 w-4" />}
                          required
                          disabled={loading || Boolean(authSuccess)}
                        />

                        <AnimatePresence mode="wait">
                          {error && (
                            <motion.p
                              key={errorKey}
                              initial={{ opacity: 0, x: -6 }}
                              animate={{ opacity: 1, x: [0, -4, 4, -2, 0] }}
                              exit={{ opacity: 0, y: -4 }}
                              transition={{ duration: 0.28 }}
                              className="text-xs text-destructive bg-destructive/10 border border-destructive/30 rounded-md p-2.5"
                              data-testid="login-error-msg"
                            >
                              {error}
                            </motion.p>
                          )}
                        </AnimatePresence>

                        <motion.div whileHover={!loading && !authSuccess ? { y: -1 } : undefined} whileTap={{ scale: 0.985 }}>
                          <Button
                            type="submit"
                            className="w-full h-11"
                            disabled={loading || Boolean(authSuccess)}
                          >
                            {authSuccess ? (
                              <>
                                <CheckCircle2 className="h-4 w-4 text-emerald-400 mr-2" />
                                <span>Entering Exam...</span>
                              </>
                            ) : loading ? (
                              <>
                                <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                                <span>Verifying...</span>
                              </>
                            ) : (
                              "Enter with Code"
                            )}
                          </Button>
                        </motion.div>
                      </motion.form>
                    </TabsContent>
                  </Tabs>
                </CardContent>
              </Card>
              </div>
            </motion.section>
          </motion.div>
        </main>

        {/* Sections 2-7: Daily Tech Intelligence, Daily CS Knowledge, AI & Cyber, Features, Reviews, About */}
        <div className="relative z-10">
          <LandingContentSections />
        </div>

        {/* Page Footer */}
        <footer className="ef-contact relative z-10" aria-label="Developer contact" data-testid="login-page-footer">
          <div className="ef-contact-inner">
            <div className="ef-contact-author">
              <span className="ef-contact-mark" aria-hidden="true">SM</span>
              <div>
                <small>EXAMFORGE · BUILT BY</small>
                <strong>Soundar M</strong>
              </div>
            </div>
            <nav className="ef-contact-links" aria-label="Contact Soundar M">
              <a href="mailto:kit28.24cs164@gmail.com">
                <Mail aria-hidden="true" />
                <span><small>Contact</small>kit28.24cs164@gmail.com</span>
              </a>
              <a href="https://soundar-portfolio.vercel.app/" target="_blank" rel="noopener noreferrer">
                <Code2 aria-hidden="true" />
                Portfolio
                <span className="ef-contact-arrow" aria-hidden="true">↗</span>
              </a>
              <a href="https://www.linkedin.com/in/soundar-m-922668323/" target="_blank" rel="noopener noreferrer">
                <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <path d="M3 3h18v18H3z" fill="none" />
                  <circle cx="5" cy="5" r="2.1" />
                  <path d="M3 9h4v12H3zm6 0h3.8v1.7c.8-1.3 2.1-2 3.9-2 3.7 0 4.6 2.4 4.6 5.7V21h-4v-6c0-1.6-.3-3-2.1-3-1.9 0-2.2 1.5-2.2 3v6H9z" />
                </svg>
                LinkedIn
                <span className="ef-contact-arrow" aria-hidden="true">↗</span>
              </a>
            </nav>
          </div>
          <style>{`
        .ef-contact {
          position: relative;
          isolation: isolate;
          overflow: hidden;
          background: radial-gradient(ellipse at 16% 140%, #10514f, transparent 60%), #091725;
          color: #f5fafb;
          border-top: 1px solid #275254;
        }
        .ef-contact::before {
          content: "";
          position: absolute;
          inset: 0;
          z-index: -1;
          background: radial-gradient(#86e6d040 1px, transparent 1px) 0 0 / 17px 17px;
          mask-image: linear-gradient(100deg, transparent 22%, black 72%, transparent);
        }
        .ef-contact-inner {
          max-width: 1280px;
          margin: auto;
          padding: 44px clamp(20px, 4vw, 48px);
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 28px;
          flex-wrap: wrap;
        }
        .ef-contact-author, .ef-contact-links, .ef-contact a {
          display: flex;
          align-items: center;
          gap: 12px;
        }
        .ef-contact-author { gap: 18px; }
        .ef-contact-mark {
          position: relative;
          display: grid;
          place-items: center;
          width: 62px;
          height: 62px;
          background: #0b292f;
          color: #94f7da;
          border-radius: 50%;
          font: 700 21px monospace;
          letter-spacing: -1px;
        }
        .ef-contact-mark::after {
          content: "";
          position: absolute;
          inset: -4px;
          border-radius: inherit;
          border: 2px solid #65e7ce40;
          border-top-color: #79f2d4;
          border-right-color: #79f2d4;
        }
        .ef-contact-author small {
          display: block;
          font-size: 11px;
          line-height: 1.5;
          letter-spacing: .16em;
          color: #91e7d7;
          font-weight: 600;
        }
        .ef-contact-author strong { font-size: 26px; letter-spacing: -.04em; }
        .ef-contact-links { flex-wrap: wrap; }
        .ef-contact a {
          position: relative;
          min-height: 52px;
          padding: 10px 16px;
          border-radius: 15px;
          background: #142737;
          border: 1px solid #385162;
          color: #f7fbff;
          text-decoration: none;
          font-size: 14px;
          font-weight: 600;
        }
        .ef-contact a:first-child { background: #a3f3df; color: #073c36; border-color: transparent; }
        .ef-contact a small { display: block; font-size: 11px; line-height: 1.2; font-weight: 500; }
        .ef-contact a:focus-visible { outline: 3px solid #9df8df; outline-offset: 4px; }
        .ef-contact a:hover { border-color: #8aecd4; box-shadow: 0 8px 26px #00d1ac22; }
        .ef-contact svg { width: 19px; height: 19px; flex: none; }
        .ef-contact-arrow { color: #97eddc; font-size: 18px; margin-left: auto; }
        @media (max-width: 700px) {
          .ef-contact-inner { padding-block: 32px; }
          .ef-contact-links { display: grid; grid-template-columns: 1fr 1fr; width: 100%; gap: 9px; }
          .ef-contact a { padding: 10px; gap: 7px; font-size: 13px; }
          .ef-contact a:first-child { grid-column: 1 / -1; overflow-wrap: anywhere; }
        }
        @media (prefers-reduced-motion: no-preference) {
          .ef-contact a, .ef-contact-arrow { transition: transform 230ms cubic-bezier(.2,.8,.2,1), box-shadow 230ms, border-color 230ms; }
          .ef-contact a:hover { transform: translateY(-3px); }
          .ef-contact a:active { transform: scale(.97); }
          .ef-contact a:hover .ef-contact-arrow { transform: translate(2px,-2px); }
          .ef-contact:focus-within .ef-contact-mark::after, .ef-contact:hover .ef-contact-mark::after { animation: efSignatureSpin 1s ease-in-out; }
          @supports (animation-timeline: view()) {
            .ef-contact-author, .ef-contact-links { animation: efSignatureReveal linear both; animation-timeline: view(); animation-range: entry 0% entry 90%; }
            .ef-contact-links { animation-range: entry 10% entry 100%; }
          }
        }
        @keyframes efSignatureSpin { to { transform: rotate(360deg); } }
        @keyframes efSignatureReveal { from { opacity: .45; transform: translateY(12px); } to { opacity: 1; transform: none; } }
          `}</style>
        </footer>
      </div>
    </MotionConfig>
  );
}
