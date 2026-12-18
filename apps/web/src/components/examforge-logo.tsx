"use client";

import React from "react";
import { cn } from "@/lib/utils";

export function ExamForgeLogo({
  size = 28,
  showText = true,
  subtitle,
  className,
}: {
  size?: number;
  showText?: boolean;
  subtitle?: string;
  className?: string;
}) {
  return (
    <span className={cn("inline-flex items-center gap-2.5 select-none", className)}>
      <svg
        width={size}
        height={size}
        viewBox="0 0 64 64"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="shrink-0 rounded-lg shadow-xs"
        aria-hidden="true"
      >
        <rect width="64" height="64" rx="14" fill="#0F172A" />
        <path
          d="M32 10L50 17.5V31.5C50 42.6 42.3 51.8 32 54.5C21.7 51.8 14 42.6 14 31.5V17.5L32 10Z"
          fill="#4F46E5"
          fillOpacity="0.18"
          stroke="#6366F1"
          strokeWidth="2.5"
          strokeLinejoin="round"
        />
        <path d="M25 27L20.5 32L25 37" stroke="#F8FAFC" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M39 27L43.5 32L39 37" stroke="#F8FAFC" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M34 25L30 39" stroke="#818CF8" strokeWidth="2.8" strokeLinecap="round" />
      </svg>
      {showText && (
        <span className="flex flex-col leading-none">
          <span className="font-bold tracking-tight text-foreground">ExamForge</span>
          {subtitle && (
            <span className="text-[11px] font-normal text-muted-foreground mt-0.5">{subtitle}</span>
          )}
        </span>
      )}
    </span>
  );
}
