"use client";

import React, { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { TopProgressBar } from "@/components/ui/loading";

export function GlobalProgressIndicator() {
  const pathname = usePathname();
  const [navigating, setNavigating] = useState(false);

  useEffect(() => {
    setNavigating(false);
  }, [pathname]);

  useEffect(() => {
    function onClick(e: MouseEvent) {
      const a = (e.target as HTMLElement | null)?.closest("a[href]") as HTMLAnchorElement | null;
      if (!a) return;
      const href = a.getAttribute("href");
      if (!href || href.startsWith("#") || href.startsWith("http") || a.target === "_blank") return;
      if (href !== pathname) {
        setNavigating(true);
        setTimeout(() => setNavigating(false), 6000);
      }
    }
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [pathname]);

  return <TopProgressBar active={navigating} />;
}
