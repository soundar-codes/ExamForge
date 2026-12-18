"use client";

import React, { useEffect, useId, useState } from "react";
import { motion, useMotionValue, useSpring, useReducedMotion, type Variants } from "framer-motion";
import { cn } from "@/lib/utils";

export const EF_EASE = [0.22, 1, 0.36, 1] as const;

export const EF_TIMING = {
  micro: 0.16,
  interactive: 0.24,
  page: 0.38,
  sequence: 0.55,
} as const;

export const staggerContainer: Variants = {
  hidden: { opacity: 0 },
  visible: {
    opacity: 1,
    transition: {
      staggerChildren: 0.06,
      delayChildren: 0.04,
    },
  },
};

export const staggerItem: Variants = {
  hidden: { opacity: 0, y: 10 },
  visible: {
    opacity: 1,
    y: 0,
    transition: { duration: EF_TIMING.page, ease: EF_EASE },
  },
};

export const cardReveal: Variants = {
  hidden: { opacity: 0, y: 14, scale: 0.985 },
  visible: {
    opacity: 1,
    y: 0,
    scale: 1,
    transition: { duration: EF_TIMING.sequence, ease: EF_EASE },
  },
};

export function InteractiveAmbientBackground() {
  const prefersReduced = useReducedMotion();
  const mouseX = useMotionValue(-400);
  const mouseY = useMotionValue(-400);
  const springX = useSpring(mouseX, { stiffness: 120, damping: 24, mass: 0.5 });
  const springY = useSpring(mouseY, { stiffness: 120, damping: 24, mass: 0.5 });

  useEffect(() => {
    if (prefersReduced) return;
    const onMove = (e: PointerEvent) => {
      mouseX.set(e.clientX - 240);
      mouseY.set(e.clientY - 240);
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => window.removeEventListener("pointermove", onMove);
  }, [mouseX, mouseY, prefersReduced]);

  return (
    <div className="pointer-events-none fixed inset-0 overflow-hidden -z-10" aria-hidden="true">
      {/* Subtle static ambient mesh */}
      <div
        className="absolute -top-40 -left-32 h-[480px] w-[480px] rounded-full opacity-25 dark:opacity-20 blur-3xl"
        style={{ background: "radial-gradient(circle, rgba(99,102,241,0.35) 0%, transparent 70%)" }}
      />
      <div
        className="absolute -bottom-40 -right-32 h-[480px] w-[480px] rounded-full opacity-20 dark:opacity-15 blur-3xl"
        style={{ background: "radial-gradient(circle, rgba(59,130,246,0.28) 0%, transparent 70%)" }}
      />
      {/* Pointer-reactive GPU-translated spotlight */}
      {!prefersReduced && (
        <motion.div
          className="hidden md:block absolute top-0 left-0 h-[480px] w-[480px] rounded-full opacity-20 dark:opacity-15 blur-3xl will-change-transform"
          style={{
            x: springX,
            y: springY,
            background: "radial-gradient(circle, rgba(99,102,241,0.32) 0%, transparent 65%)",
          }}
        />
      )}
    </div>
  );
}

export function FloatingField({
  id,
  label,
  type = "text",
  value,
  onChange,
  icon,
  rightSlot,
  required,
  disabled,
  maxLength,
  autoComplete,
  className,
}: {
  id?: string;
  label: string;
  type?: string;
  value: string;
  onChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  icon?: React.ReactNode;
  rightSlot?: React.ReactNode;
  required?: boolean;
  disabled?: boolean;
  maxLength?: number;
  autoComplete?: string;
  className?: string;
}) {
  const autoId = useId();
  const inputId = id || autoId;
  const [focused, setFocused] = useState(false);
  const raised = focused || value.length > 0;

  return (
    <div className={cn("relative", className)}>
      {icon && (
        <span
          className={cn(
            "absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none transition-colors duration-200",
            focused ? "text-primary" : "text-muted-foreground"
          )}
        >
          {icon}
        </span>
      )}
      <input
        id={inputId}
        type={type}
        value={value}
        onChange={onChange}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        required={required}
        disabled={disabled}
        maxLength={maxLength}
        autoComplete={autoComplete}
        placeholder=" "
        className={cn(
          "peer w-full h-12 rounded-lg border bg-background/80 text-sm text-foreground outline-none transition-all duration-200",
          "pt-4 pb-1.5",
          icon ? "pl-9" : "pl-3.5",
          rightSlot ? "pr-10" : "pr-3.5",
          focused
            ? "border-primary ring-2 ring-primary/20 shadow-xs"
            : "border-input hover:border-foreground/30",
          disabled && "opacity-60 cursor-not-allowed"
        )}
      />
      <label
        htmlFor={inputId}
        className={cn(
          "pointer-events-none absolute transition-all duration-200 ease-out origin-left",
          icon ? "left-9" : "left-3.5",
          raised
            ? "top-1.5 text-[11px] font-medium text-primary"
            : "top-1/2 -translate-y-1/2 text-sm text-muted-foreground"
        )}
      >
        {label}
      </label>
      {rightSlot && (
        <div className="absolute right-2.5 top-1/2 -translate-y-1/2">{rightSlot}</div>
      )}
    </div>
  );
}
