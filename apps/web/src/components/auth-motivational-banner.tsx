"use client";

import React, { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Sparkles } from "lucide-react";
import { AUTH_MOTIVATIONAL_QUOTES, pickRandomQuoteStart } from "@/lib/auth-motivational-quotes";
import { EF_EASE } from "@/components/motion-primitives";

export function AuthMotivationalBanner() {
  const [idx, setIdx] = useState(0);

  useEffect(() => {
    setIdx(pickRandomQuoteStart());
    const id = window.setInterval(() => {
      if (document.visibilityState === "hidden") return;
      setIdx((prev) => {
        const step = 1 + Math.floor(Math.random() * 5);
        return (prev + step) % AUTH_MOTIVATIONAL_QUOTES.length;
      });
    }, 5200);
    return () => window.clearInterval(id);
  }, []);

  const quote = AUTH_MOTIVATIONAL_QUOTES[idx];

  return (
    <div
      data-testid="auth-motivational-banner"
      aria-live="polite"
      className="min-h-[3rem] flex items-center rounded-xl border border-indigo-400/20 bg-indigo-950/25 dark:bg-indigo-950/40 backdrop-blur-sm px-4 py-2.5 shadow-xs"
    >
      <Sparkles className="h-4 w-4 text-cyan-500 dark:text-cyan-300 shrink-0 mr-2.5" aria-hidden="true" />
      <div className="relative overflow-hidden flex-1 min-h-[1.5rem] flex items-center">
        <AnimatePresence mode="wait" initial={false}>
          <motion.p
            key={idx}
            initial={{ opacity: 0, y: 8, filter: "blur(6px)" }}
            animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
            exit={{ opacity: 0, y: -8, filter: "blur(6px)" }}
            transition={{ duration: 0.45, ease: EF_EASE }}
            className="text-xs sm:text-sm font-medium text-foreground/90 leading-snug"
          >
            {quote}
          </motion.p>
        </AnimatePresence>
      </div>
    </div>
  );
}
