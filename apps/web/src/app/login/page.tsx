"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { signIn } from "next-auth/react";
import { useRouter } from "next/navigation";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError("");
    try {
      const result = await signIn("credentials", {
        email,
        password,
        redirectTo: "/dashboard",
        redirect: false,
      });
      if (result?.error) {
        setError("Email or password is incorrect, or this account is not approved.");
      } else {
        router.push(result?.url ?? "/dashboard");
        router.refresh();
      }
    } catch {
      setError("Unable to sign in right now. Please try again.");
    } finally {
      setPending(false);
    }
  }

  async function startDemo() {
    setPending(true);
    setError("");
    try {
      const result = await signIn("demo", { redirectTo: "/dashboard", redirect: false });
      if (result?.error) {
        setError("The live demo could not be started. Please try again.");
      } else {
        router.push(result?.url ?? "/dashboard");
        router.refresh();
      }
    } catch {
      setError("The live demo could not be started. Please try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <main className="relative flex min-h-screen items-center justify-center overflow-hidden bg-zinc-950 px-5 py-12 text-zinc-100">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_50%_0%,rgba(16,185,129,0.14),transparent_52%)]" />
      <div className="relative w-full max-w-md">
        <Link href="/" className="mb-8 inline-flex items-center gap-3 font-semibold tracking-tight">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl border border-emerald-400/30 bg-emerald-400/10 font-mono text-emerald-300">O</span>
          <span>Project Olivia</span>
        </Link>

        <section className="rounded-2xl border border-zinc-800 bg-zinc-900/80 p-6 shadow-2xl shadow-black/30 sm:p-8">
          <p className="font-mono text-xs uppercase tracking-[0.18em] text-emerald-300">Control plane access</p>
          <h1 className="mt-3 text-2xl font-semibold tracking-tight">Welcome back</h1>
          <p className="mt-2 text-sm text-zinc-400">Sign in to manage your projects and servers.</p>

          <form onSubmit={submit} className="mt-7 space-y-4">
            <label className="block text-sm font-medium text-zinc-300">
              Email
              <input
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                className="mt-2 w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3.5 py-3 text-sm text-white outline-none transition placeholder:text-zinc-600 focus:border-emerald-400"
                placeholder="you@example.com"
              />
            </label>
            <label className="block text-sm font-medium text-zinc-300">
              Password
              <input
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                className="mt-2 w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3.5 py-3 text-sm text-white outline-none transition placeholder:text-zinc-600 focus:border-emerald-400"
                placeholder="Your password"
              />
            </label>
            {error && (
              <p role="alert" className="rounded-lg border border-rose-400/20 bg-rose-400/5 px-3 py-2.5 text-sm text-rose-300">
                {error}
              </p>
            )}
            <button
              type="submit"
              disabled={pending}
              className="w-full rounded-lg bg-emerald-400 px-4 py-3 text-sm font-semibold text-zinc-950 transition hover:bg-emerald-300 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {pending ? "Signing in…" : "Sign In"}
            </button>
          </form>

          <div className="my-6 flex items-center gap-3 text-xs text-zinc-600">
            <span className="h-px flex-1 bg-zinc-800" />
            OR SKIP SIGNUP
            <span className="h-px flex-1 bg-zinc-800" />
          </div>
          <button
            type="button"
            onClick={startDemo}
            disabled={pending}
            className="w-full rounded-lg border border-cyan-400/25 bg-cyan-400/5 px-4 py-3 text-sm font-medium text-cyan-200 transition hover:border-cyan-300/50 hover:bg-cyan-400/10 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {pending ? "Preparing your sandbox…" : "Try Live Demo (45-Min Sandbox)"}
          </button>
          <p className="mt-3 text-center text-xs leading-5 text-zinc-500">
            A private, temporary workspace. No account or payment details required.
          </p>
        </section>

        <p className="mt-6 text-center text-xs text-zinc-600">
          <Link href="/" className="transition hover:text-zinc-300">← Back to Project Olivia</Link>
        </p>
      </div>
    </main>
  );
}
