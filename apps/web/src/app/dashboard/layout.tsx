import type { ReactNode } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { auth } from "@/auth";
import { DemoCountdown } from "@/app/dashboard/components/demo-countdown";
import { SignOutButton } from "@/app/dashboard/components/sign-out-button";

const navItems = [
  { href: "/dashboard", label: "Projects" },
  { href: "/workspaces", label: "Workspaces" },
  { href: "/dashboard/nodes", label: "Server Nodes" },
  { href: "/databases", label: "Databases" },
];

async function AuthenticatedShell({ children }: { children: ReactNode }) {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");

  const role = session.user.role;
  const displayName = session.user.name || session.user.email || "Olivia user";

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      {role === "DEMO" && session.user.expiresAt && (
        <DemoCountdown expiresAt={session.user.expiresAt} />
      )}
      <header className="sticky top-0 z-30 border-b border-zinc-800/80 bg-zinc-950/90 backdrop-blur-xl">
        <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-4 px-5 py-3.5 lg:px-8">
          <div className="flex min-w-0 items-center gap-8">
            <Link href="/dashboard" className="flex shrink-0 items-center gap-2.5 font-semibold tracking-tight">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-emerald-400/30 bg-emerald-400/10 font-mono text-sm text-emerald-300">O</span>
              <span>olivia<span className="text-emerald-300">.</span></span>
            </Link>
            <nav className="hidden items-center gap-1 sm:flex">
              {navItems.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className="rounded-lg px-3 py-2 text-sm text-zinc-400 transition hover:bg-zinc-900 hover:text-white"
                >
                  {item.label}
                </Link>
              ))}
              {role === "ADMIN" && (
                <Link
                  href="/dashboard/users"
                  className="rounded-lg px-3 py-2 text-sm text-zinc-400 transition hover:bg-zinc-900 hover:text-white"
                >
                  Users
                </Link>
              )}
            </nav>
          </div>

          <div className="flex items-center gap-3">
            <div className="max-w-24 text-right sm:max-w-48">
              <p className="truncate text-[10px] font-medium text-zinc-200 sm:text-xs">{displayName}</p>
              {session.user.email && displayName !== session.user.email && (
                <p className="max-w-48 truncate text-[11px] text-zinc-500">{session.user.email}</p>
              )}
            </div>
            <span className={`rounded-full border px-2.5 py-1 font-mono text-[10px] font-semibold tracking-wide ${
              role === "ADMIN"
                ? "border-emerald-400/25 bg-emerald-400/10 text-emerald-300"
                : role === "DEMO"
                  ? "border-cyan-300/25 bg-cyan-300/10 text-cyan-200"
                  : "border-zinc-700 bg-zinc-900 text-zinc-400"
            }`}>
              {role}
            </span>
            <SignOutButton />
          </div>
        </div>
        <nav className="flex gap-1 border-t border-zinc-900 px-5 py-2 sm:hidden">
          {navItems.map((item) => (
            <Link key={item.href} href={item.href} className="rounded-md px-3 py-1.5 text-xs text-zinc-400 hover:text-white">
              {item.label}
            </Link>
          ))}
          {role === "ADMIN" && (
            <Link href="/dashboard/users" className="rounded-md px-3 py-1.5 text-xs text-zinc-400 hover:text-white">
              Users
            </Link>
          )}
        </nav>
      </header>
      <main className="mx-auto max-w-[1440px] px-5 py-8 lg:px-8 lg:py-10">{children}</main>
    </div>
  );
}

export default function DashboardLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-zinc-950 flex items-center justify-center text-sm text-zinc-400">
          Loading workspace...
        </div>
      }
    >
      <AuthenticatedShell>{children}</AuthenticatedShell>
    </Suspense>
  );
}
