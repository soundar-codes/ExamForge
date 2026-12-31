"use client";

import React, { useEffect, useRef } from "react";

const SYMBOLS = [
  { text: "{ }", x: "7%", y: "18%", size: "text-xl", delay: "0s", dur: "18s" },
  { text: "O(log n)", x: "84%", y: "14%", size: "text-xs", delay: "-3s", dur: "22s" },
  { text: "λ", x: "14%", y: "74%", size: "text-2xl", delay: "-6s", dur: "19s" },
  { text: "Σ", x: "89%", y: "66%", size: "text-2xl", delay: "-2s", dur: "21s" },
  { text: "→", x: "42%", y: "10%", size: "text-lg", delay: "-8s", dur: "24s" },
  { text: "⟨T, E⟩", x: "52%", y: "84%", size: "text-sm", delay: "-5s", dur: "20s" },
  { text: "∞", x: "29%", y: "28%", size: "text-xl", delay: "-11s", dur: "25s" },
  { text: "Δ", x: "72%", y: "42%", size: "text-lg", delay: "-4s", dur: "23s" },
  { text: "π", x: "6%", y: "48%", size: "text-xl", delay: "-9s", dur: "20s" },
  { text: "DP[i]", x: "78%", y: "86%", size: "text-xs", delay: "-7s", dur: "22s" },
];

/**
 * Lightweight, GPU-accelerated ambient aurora + floating math/CS symbols +
 * Canvas 2D neural-network particles strictly for authentication pages.
 * Automatically reduces density on mobile, pauses when hidden, and respects prefers-reduced-motion.
 */
export function AuthAuroraBackground() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const layerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) return;

    // Gentle cursor parallax on symbol layer
    let rafParallax = 0;
    const onPointerMove = (e: PointerEvent) => {
      if (!layerRef.current || rafParallax) return;
      rafParallax = window.requestAnimationFrame(() => {
        rafParallax = 0;
        if (!layerRef.current) return;
        const nx = (e.clientX / Math.max(1, window.innerWidth) - 0.5) * 14;
        const ny = (e.clientY / Math.max(1, window.innerHeight) - 0.5) * 10;
        layerRef.current.style.transform = `translate3d(${nx.toFixed(1)}px, ${ny.toFixed(1)}px, 0)`;
      });
    };
    window.addEventListener("pointermove", onPointerMove, { passive: true });

    // Subtle neural-network particle canvas
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) {
      return () => window.removeEventListener("pointermove", onPointerMove);
    }

    const isCompact = window.innerWidth < 768 || (navigator.hardwareConcurrency || 4) <= 2;
    const count = isCompact ? 18 : 34;
    let width = (canvas.width = window.innerWidth);
    let height = (canvas.height = window.innerHeight);

    const pts = Array.from({ length: count }, () => ({
      x: Math.random() * width,
      y: Math.random() * height,
      vx: (Math.random() - 0.5) * 0.28,
      vy: (Math.random() - 0.5) * 0.28,
      r: 1.2 + Math.random() * 1.4,
    }));

    const onResize = () => {
      width = canvas.width = window.innerWidth;
      height = canvas.height = window.innerHeight;
    };
    window.addEventListener("resize", onResize, { passive: true });

    let rafId = 0;
    let paused = document.visibilityState === "hidden";
    const onVis = () => {
      paused = document.visibilityState === "hidden";
      if (!paused && !rafId) rafId = window.requestAnimationFrame(draw);
    };
    document.addEventListener("visibilitychange", onVis);

    const maxDist = isCompact ? 110 : 145;
    const draw = () => {
      if (paused) {
        rafId = 0;
        return;
      }
      ctx.clearRect(0, 0, width, height);
      const isDark = document.documentElement.classList.contains("dark");
      const dotColor = isDark ? "rgba(125, 211, 252, 0.42)" : "rgba(79, 70, 229, 0.25)";
      const lineRGB = isDark ? "129, 140, 248" : "79, 70, 229";

      for (let i = 0; i < pts.length; i++) {
        const p = pts[i];
        p.x += p.vx;
        p.y += p.vy;
        if (p.x < 0 || p.x > width) p.vx *= -1;
        if (p.y < 0 || p.y > height) p.vy *= -1;

        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fillStyle = dotColor;
        ctx.fill();

        for (let j = i + 1; j < pts.length; j++) {
          const q = pts[j];
          const dx = p.x - q.x;
          const dy = p.y - q.y;
          const d = Math.hypot(dx, dy);
          if (d < maxDist) {
            ctx.beginPath();
            ctx.moveTo(p.x, p.y);
            ctx.lineTo(q.x, q.y);
            ctx.strokeStyle = `rgba(${lineRGB}, ${((1 - d / maxDist) * (isDark ? 0.16 : 0.1)).toFixed(3)})`;
            ctx.lineWidth = 0.8;
            ctx.stroke();
          }
        }
      }
      rafId = window.requestAnimationFrame(draw);
    };
    rafId = window.requestAnimationFrame(draw);

    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("resize", onResize);
      document.removeEventListener("visibilitychange", onVis);
      if (rafId) window.cancelAnimationFrame(rafId);
      if (rafParallax) window.cancelAnimationFrame(rafParallax);
    };
  }, []);

  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
      {/* Aurora moving gradients */}
      <div className="ef-aurora-orb ef-aurora-indigo" />
      <div className="ef-aurora-orb ef-aurora-violet" />
      <div className="ef-aurora-orb ef-aurora-cyan" />

      {/* Subtle neural-network particle canvas */}
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full opacity-80" />

      {/* Floating CS / Math symbols with gentle cursor parallax */}
      <div ref={layerRef} className="absolute inset-0 transition-transform duration-300 ease-out will-change-transform">
        {SYMBOLS.map((s) => (
          <span
            key={s.text}
            style={{
              left: s.x,
              top: s.y,
              animationDelay: s.delay,
              animationDuration: s.dur,
            }}
            className={`ef-float-sym absolute font-mono font-semibold select-none text-indigo-500/15 dark:text-cyan-300/12 ${s.size}`}
          >
            {s.text}
          </span>
        ))}
      </div>

      <style>{`
        .ef-aurora-orb {
          position: absolute;
          border-radius: 9999px;
          filter: blur(84px);
          opacity: 0.28;
          will-change: transform;
        }
        .dark .ef-aurora-orb { opacity: 0.24; }
        .ef-aurora-indigo {
          width: 48vw; height: 48vw; min-width: 320px; min-height: 320px;
          top: -14%; left: -10%;
          background: radial-gradient(circle, rgba(79,70,229,0.75), rgba(30,27,75,0) 70%);
          animation: efAuroraDriftA 26s ease-in-out infinite alternate;
        }
        .ef-aurora-violet {
          width: 42vw; height: 42vw; min-width: 280px; min-height: 280px;
          top: 22%; right: -10%;
          background: radial-gradient(circle, rgba(124,58,237,0.65), rgba(15,23,42,0) 70%);
          animation: efAuroraDriftB 30s ease-in-out infinite alternate;
        }
        .ef-aurora-cyan {
          width: 38vw; height: 38vw; min-width: 260px; min-height: 260px;
          bottom: -14%; left: 26%;
          background: radial-gradient(circle, rgba(6,182,212,0.5), rgba(15,23,42,0) 70%);
          animation: efAuroraDriftC 28s ease-in-out infinite alternate;
        }
        .ef-float-sym {
          animation: efSymbolFloat 20s ease-in-out infinite;
          will-change: transform, opacity;
        }
        @keyframes efAuroraDriftA {
          from { transform: translate3d(0, 0, 0) scale(1); }
          to { transform: translate3d(6vw, 5vh, 0) scale(1.1); }
        }
        @keyframes efAuroraDriftB {
          from { transform: translate3d(0, 0, 0) scale(1); }
          to { transform: translate3d(-5vw, 6vh, 0) scale(1.08); }
        }
        @keyframes efAuroraDriftC {
          from { transform: translate3d(0, 0, 0) scale(1); }
          to { transform: translate3d(5vw, -5vh, 0) scale(1.12); }
        }
        @keyframes efSymbolFloat {
          0%, 100% { transform: translate3d(0, 0, 0) rotate(0deg); opacity: 0.7; }
          50% { transform: translate3d(8px, -16px, 0) rotate(3deg); opacity: 1; }
        }
        @media (prefers-reduced-motion: reduce) {
          .ef-aurora-orb, .ef-float-sym { animation: none !important; }
        }
      `}</style>
    </div>
  );
}
