"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

type Props = { expiresAt: string };

function getRemainingSeconds(expiresAt: string): number {
  return Math.max(0, Math.ceil((new Date(expiresAt).getTime() - Date.now()) / 1000));
}

function formatTime(seconds: number): string {
  const minutes = Math.floor(seconds / 60).toString().padStart(2, "0");
  const remainder = (seconds % 60).toString().padStart(2, "0");
  return `${minutes}:${remainder}`;
}

export function DemoCountdown({ expiresAt }: Props) {
  const [remaining, setRemaining] = useState(() => getRemainingSeconds(expiresAt));

  useEffect(() => {
    const timer = window.setInterval(() => {
      setRemaining(getRemainingSeconds(expiresAt));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [expiresAt]);

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-cyan-300/15 bg-cyan-300/[0.06] px-4 py-2.5 text-xs text-cyan-100 sm:px-8">
      <span className="font-medium">Demo Sandbox — expires in {formatTime(remaining)} • Max 2 projects</span>
      {remaining === 0 && (
        <Link href="/login" className="underline underline-offset-2">Start a new demo</Link>
      )}
    </div>
  );
}
