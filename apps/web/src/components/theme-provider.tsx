"use client";

import React, { createContext, useContext, useEffect, useState, useCallback } from "react";

export type ThemePreference = "light" | "dark" | "system";
export type ResolvedTheme = "light" | "dark";

const STORAGE_KEY = "examforge_theme";
const COOKIE_NAME = "examforge_theme";

function readCookieTheme(): ThemePreference | null {
  if (typeof document === "undefined") return null;
  const match = document.cookie.match(new RegExp(`(?:^|; )${COOKIE_NAME}=([^;]*)`));
  const val = match ? decodeURIComponent(match[1]) : null;
  if (val === "light" || val === "dark" || val === "system") return val;
  return null;
}

function readStoredTheme(): ThemePreference {
  if (typeof window === "undefined") return "system";
  try {
    const ls = window.localStorage.getItem(STORAGE_KEY);
    if (ls === "light" || ls === "dark" || ls === "system") return ls;
  } catch {
    // ignore storage errors
  }
  return readCookieTheme() ?? "system";
}

function getSystemTheme(): ResolvedTheme {
  if (typeof window === "undefined") return "light";
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function applyThemeToDom(pref: ThemePreference, animate = false): ResolvedTheme {
  const resolved: ResolvedTheme = pref === "system" ? getSystemTheme() : pref;
  if (typeof document !== "undefined") {
    const root = document.documentElement;
    if (animate) {
      root.classList.add("theme-transitioning");
      window.setTimeout(() => {
        root.classList.remove("theme-transitioning");
      }, 420);
    }
    root.classList.toggle("dark", resolved === "dark");
    root.style.colorScheme = resolved;
  }
  return resolved;
}

interface ThemeContextValue {
  theme: ThemePreference;
  resolvedTheme: ResolvedTheme;
  setTheme: (next: ThemePreference) => void;
}

const ThemeContext = createContext<ThemeContextValue>({
  theme: "system",
  resolvedTheme: "light",
  setTheme: () => {},
});

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = useState<ThemePreference>("system");
  const [resolvedTheme, setResolvedTheme] = useState<ResolvedTheme>("light");

  useEffect(() => {
    const initial = readStoredTheme();
    setThemeState(initial);
    setResolvedTheme(applyThemeToDom(initial));

    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onMqChange = () => {
      const current = readStoredTheme();
      if (current === "system") {
        setResolvedTheme(applyThemeToDom("system", true));
      }
    };
    mq.addEventListener("change", onMqChange);

    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY) {
        const next = readStoredTheme();
        setThemeState(next);
        setResolvedTheme(applyThemeToDom(next));
      }
    };
    window.addEventListener("storage", onStorage);

    return () => {
      mq.removeEventListener("change", onMqChange);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  const setTheme = useCallback((next: ThemePreference) => {
    setThemeState(next);
    setResolvedTheme(applyThemeToDom(next, true));
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // ignore
    }
    document.cookie = `${COOKIE_NAME}=${encodeURIComponent(next)}; path=/; max-age=31536000; SameSite=Lax`;
    // Persist on authenticated user profile in background (non-blocking)
    fetch("/api/auth/preferences", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ preferredTheme: next }),
    }).catch(() => {});
  }, []);

  return (
    <ThemeContext.Provider value={{ theme, resolvedTheme, setTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  return useContext(ThemeContext);
}
