"use client";

import React, { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { LogOut, Menu, X, KeyRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ThemeToggle } from "@/components/theme-toggle";
import { NotificationBell } from "@/components/notification-bell";
import { PortalAssistantWidget } from "@/components/portal-assistant-widget";
import { ExamForgeLogo } from "@/components/examforge-logo";

export interface NavItem {
  href: string;
  label: string;
}

export function AppShell({
  title,
  role,
  userName,
  navItems,
  hideLogout = false,
  children,
}: {
  title: string;
  role: string;
  userName: string;
  navItems: NavItem[];
  hideLogout?: boolean;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const router = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [hasActiveAttempt, setHasActiveAttempt] = useState(hideLogout);

  React.useEffect(() => {
    setHasActiveAttempt(hideLogout);
  }, [hideLogout]);

  React.useEffect(() => {
    if (role !== "STUDENT") return;
    let cancelled = false;
    async function checkActive() {
      try {
        const res = await fetch("/api/student/exams", { cache: "no-store" });
        if (!res.ok || cancelled) return;
        const d = await res.json();
        const active = (d.enrollments || []).some((e: { hasOpenAttempt?: boolean }) => e.hasOpenAttempt);
        if (!cancelled) setHasActiveAttempt(active);
      } catch {
        // ignore
      }
    }
    const onChanged = () => checkActive();
    window.addEventListener("exam-state-changed", onChanged);
    return () => {
      cancelled = true;
      window.removeEventListener("exam-state-changed", onChanged);
    };
  }, [role]);

  const isExamTakeRoute =
    role === "STUDENT" && pathname.includes("/student/exam/") && pathname.endsWith("/take");

  const effectiveHideLogout =
    role === "STUDENT" && (hasActiveAttempt || isExamTakeRoute);

  if (isExamTakeRoute) {
    return (
      <div className="min-h-screen w-full bg-background text-foreground" data-testid="exam-fullscreen-shell">
        {children}
      </div>
    );
  }

  async function handleLogout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
    router.refresh();
  }

  const rootPath = `/${role.toLowerCase()}`;

  const currentFull = searchParams.toString() ? `${pathname}?${searchParams.toString()}` : pathname;
  const isNavActive = (href: string) => {
    if (href.includes("?")) return currentFull === href;
    const cleanHref = href.split("?")[0];
    if (cleanHref === rootPath) return pathname === rootPath && !searchParams.toString();
    return (pathname === cleanHref && !searchParams.toString()) || pathname.startsWith(cleanHref + "/");
  };

  return (
    <div className="min-h-screen flex bg-background text-foreground">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-60 lg:shrink-0 border-r border-border bg-card">
        <div className="h-14 px-4 flex items-center gap-2 border-b border-border text-base">
          <ExamForgeLogo size={26} />
          <Badge variant="outline" className="ml-auto text-[10px]">{role}</Badge>
        </div>
        <nav className="flex-1 overflow-y-auto p-3 space-y-1">
          {navItems.map((item) => {
            const active = isNavActive(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={`ef-nav-item ef-focus-ring block px-3 py-2 rounded-md text-sm font-medium ${
                  active
                    ? "bg-primary text-primary-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground hover:bg-muted/70"
                }`}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>
        <div className="p-3 border-t border-border text-xs text-muted-foreground space-y-2">
          <div className="truncate font-medium text-foreground">{userName}</div>
          <div className="flex items-center gap-3 flex-wrap">
            <Link href="/change-password" className="inline-flex items-center gap-1 hover:text-foreground">
              <KeyRound className="h-3.5 w-3.5" />
              <span>Password</span>
            </Link>
            <Link href="/feedback" className="inline-flex items-center gap-1 hover:text-foreground">
              <span>Feedback / Issue</span>
            </Link>
          </div>
        </div>
      </aside>

      {/* Mobile Sidebar Overlay */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-black/50 backdrop-blur-[1px]" onClick={() => setMobileOpen(false)} />
          <aside className="relative w-64 max-w-[80vw] bg-card border-r border-border flex flex-col z-10 ef-drawer-enter">
            <div className="h-14 px-4 flex items-center justify-between border-b border-border">
              <ExamForgeLogo size={24} />
              <button type="button" onClick={() => setMobileOpen(false)} aria-label="Close navigation" className="p-1 rounded hover:bg-muted">
                <X className="h-5 w-5" />
              </button>
            </div>
            <nav className="flex-1 overflow-y-auto p-3 space-y-1">
              {navItems.map((item) => {
                const active = isNavActive(item.href);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    aria-current={active ? "page" : undefined}
                    onClick={() => setMobileOpen(false)}
                    className={`ef-nav-item ef-focus-ring block px-3 py-2 rounded-md text-sm font-medium ${
                      active
                        ? "bg-primary text-primary-foreground shadow-xs"
                        : "text-muted-foreground hover:text-foreground hover:bg-muted/70"
                    }`}
                  >
                    {item.label}
                  </Link>
                );
              })}
            </nav>
          </aside>
        </div>
      )}

      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-14 border-b border-border bg-card/95 backdrop-blur-xs px-4 flex items-center justify-between gap-3 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="lg:hidden"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation"
            >
              <Menu className="h-5 w-5" />
            </Button>
            <h1 className="text-base sm:text-lg font-semibold tracking-tight truncate">{title}</h1>
          </div>
          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <span className="text-sm text-muted-foreground hidden md:inline">{userName}</span>
            <Button variant="ghost" size="sm" asChild className="hidden sm:inline-flex">
              <Link href="/change-password">Password</Link>
            </Button>
            <NotificationBell />
            <ThemeToggle />
            {!effectiveHideLogout && (
              <Button variant="outline" size="sm" onClick={handleLogout} data-testid="logout-btn">
                <LogOut className="h-4 w-4" />
                <span className="hidden sm:inline ml-1">Logout</span>
              </Button>
            )}
          </div>
        </header>

        <main key={pathname} className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 ef-page-enter overflow-x-hidden">
          {children}
        </main>
      </div>

      {(role === "TEACHER" || role === "ADMIN") && <PortalAssistantWidget role={role} />}
    </div>
  );
}
