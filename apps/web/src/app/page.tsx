import Link from "next/link";
import { Suspense } from "react";
import { auth } from "@/auth";
import { DemoSignInButton } from "@/app/components/demo-sign-in-button";

const features = [
  {
    number: "01",
    title: "Deploy from Git",
    description: "Connect a repository and turn every push into a repeatable deployment.",
  },
  {
    number: "02",
    title: "Bring your own servers",
    description: "Run workloads on infrastructure you own and control across multiple nodes.",
  },
  {
    number: "03",
    title: "Observe every build",
    description: "Follow live deployment output and manage containers from one control plane.",
  },
];

async function HomeContent() {
  const session = await auth();

  return (
    <main className="relative min-h-screen overflow-hidden bg-zinc-950 text-zinc-100">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_55%_-10%,rgba(16,185,129,0.16),transparent_48%)]" />
      <header className="relative mx-auto flex max-w-7xl items-center justify-between px-6 py-6 lg:px-10">
        <Link href="/" className="flex items-center gap-3 font-semibold tracking-tight">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl border border-emerald-400/30 bg-emerald-400/10 font-mono text-emerald-300">
            O
          </span>
          <span>olivia<span className="text-emerald-300">.</span></span>
        </Link>
        <a
          href="https://github.com"
          target="_blank"
          rel="noreferrer"
          className="text-sm text-zinc-400 transition hover:text-white"
        >
          Open source
        </a>
      </header>

      <section className="relative mx-auto grid max-w-7xl items-center gap-14 px-6 pb-24 pt-16 lg:grid-cols-[1.05fr_0.95fr] lg:px-10 lg:pb-32 lg:pt-24">
        <div>
          <div className="mb-7 inline-flex items-center gap-2 rounded-full border border-emerald-400/20 bg-emerald-400/5 px-3 py-1.5 text-xs font-medium text-emerald-300">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
            YOUR SERVERS. YOUR PLATFORM.
          </div>
          <h1 className="max-w-3xl text-5xl font-semibold leading-[1.08] tracking-[-0.045em] sm:text-6xl lg:text-7xl">
            Ship software.
            <br />
            <span className="text-zinc-500">Keep the keys.</span>
          </h1>
          <p className="mt-7 max-w-xl text-lg leading-8 text-zinc-400">
            Project Olivia is an open-source, self-hosted multi-server PaaS. Deploy from
            Git to infrastructure you control, with live build logs and a single calm
            control plane.
          </p>
          <div className="mt-9 flex flex-wrap items-center gap-3">
            {session ? (
              <Link
                href="/dashboard"
                className="rounded-lg bg-emerald-400 px-5 py-3 text-sm font-semibold text-zinc-950 transition hover:bg-emerald-300"
              >
                Go to Dashboard <span aria-hidden="true">→</span>
              </Link>
            ) : (
              <>
                <Link
                  href="/login"
                  className="rounded-lg bg-emerald-400 px-5 py-3 text-sm font-semibold text-zinc-950 transition hover:bg-emerald-300"
                >
                  Sign In <span aria-hidden="true">→</span>
                </Link>
                <DemoSignInButton className="rounded-lg border border-zinc-700 bg-zinc-900/70 px-5 py-3 text-sm font-medium text-zinc-200 transition hover:border-zinc-500 hover:bg-zinc-800" />
              </>
            )}
          </div>
          <div className="mt-8 flex items-center gap-3 text-xs text-zinc-500">
            <span className="font-mono text-emerald-400">45 min</span>
            <span>isolated live demo</span>
            <span className="text-zinc-700">/</span>
            <span>no signup required</span>
          </div>
        </div>

        <div className="relative">
          <div className="absolute -inset-5 rounded-3xl bg-emerald-400/5 blur-2xl" />
          <div className="relative overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900/80 shadow-2xl shadow-black/40">
            <div className="flex items-center justify-between border-b border-zinc-800 px-5 py-4">
              <div className="flex items-center gap-2">
                <span className="h-2.5 w-2.5 rounded-full bg-rose-400/80" />
                <span className="h-2.5 w-2.5 rounded-full bg-amber-300/80" />
                <span className="h-2.5 w-2.5 rounded-full bg-emerald-400/80" />
              </div>
              <span className="font-mono text-xs text-zinc-500">deployment · live output</span>
            </div>
            <div className="space-y-4 p-6 font-mono text-xs sm:p-8 sm:text-sm">
              <p className="text-zinc-500"><span className="text-emerald-400">➜</span> olivia deploy --project storefront</p>
              <p className="text-zinc-400">Cloning repository <span className="text-cyan-300">github.com/acme/storefront</span>…</p>
              <p className="text-zinc-400">Detected runtime <span className="text-emerald-300">nextjs</span></p>
              <p className="text-zinc-400">Building image <span className="text-zinc-200">olivia-storefront:latest</span></p>
              <div className="h-1.5 overflow-hidden rounded-full bg-zinc-800">
                <div className="h-full w-[78%] rounded-full bg-gradient-to-r from-emerald-500 to-cyan-400" />
              </div>
              <div className="rounded-lg border border-emerald-400/15 bg-emerald-400/5 px-4 py-3 text-emerald-300">
                ✓ Container healthy · storefront.dragoleo.site
              </div>
              <p className="pt-1 text-zinc-600">Built on your infrastructure, not someone else’s.</p>
            </div>
          </div>
        </div>
      </section>

      <section className="relative border-t border-zinc-900 bg-zinc-950/80">
        <div className="mx-auto grid max-w-7xl gap-8 px-6 py-14 md:grid-cols-3 lg:px-10">
          {features.map((feature) => (
            <article key={feature.number} className="border-l border-zinc-800 pl-5">
              <span className="font-mono text-xs text-emerald-400">{feature.number}</span>
              <h2 className="mt-3 text-base font-semibold text-zinc-100">{feature.title}</h2>
              <p className="mt-2 max-w-sm text-sm leading-6 text-zinc-500">{feature.description}</p>
            </article>
          ))}
        </div>
      </section>
      <footer className="relative border-t border-zinc-900 px-6 py-6 text-center text-xs text-zinc-600">
        Project Olivia · Open-source infrastructure, on your terms.
      </footer>
    </main>
  );
}

export default function Home() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-zinc-950 flex items-center justify-center text-sm text-zinc-400">
          Loading Project Olivia...
        </div>
      }
    >
      <HomeContent />
    </Suspense>
  );
}
