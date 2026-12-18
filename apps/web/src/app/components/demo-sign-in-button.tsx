"use client";

import { useState } from "react";
import { signIn } from "next-auth/react";

type Props = { className?: string };

export function DemoSignInButton({ className = "" }: Props) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function startDemo() {
    setPending(true);
    setError("");
    try {
      const result = await signIn("demo", { redirectTo: "/dashboard", redirect: false });
      if (result?.error) {
        setError("The live demo could not be started. Please try again.");
      } else {
        window.location.assign(result?.url ?? "/dashboard");
      }
    } catch {
      setError("The live demo could not be started. Please try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <span className="inline-flex flex-col items-start">
      <button type="button" className={className} disabled={pending} onClick={startDemo}>
        {pending ? "Starting sandbox…" : "Try Live Demo"}
      </button>
      {error && <span role="alert" className="mt-2 text-xs text-rose-300">{error}</span>}
    </span>
  );
}
