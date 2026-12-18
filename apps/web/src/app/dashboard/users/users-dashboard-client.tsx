"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { formatDate, formatDateTime } from "@/lib/date-format";

type UserRecord = {
  id: string;
  email: string;
  name: string | null;
  role: "ADMIN" | "USER" | "DEMO";
  isApproved: boolean;
  expiresAt: string | null;
  createdAt: string;
  _count: { projects: number };
};

const controlClass = "mt-1.5 w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2.5 text-sm text-zinc-100 outline-none focus:border-emerald-400";

function RoleBadge({ role }: { role: UserRecord["role"] }) {
  const color = role === "ADMIN"
    ? "border-emerald-400/25 bg-emerald-400/10 text-emerald-300"
    : role === "DEMO"
      ? "border-cyan-300/25 bg-cyan-300/10 text-cyan-200"
      : "border-zinc-700 bg-zinc-800 text-zinc-300";
  return <span className={`rounded-full border px-2.5 py-1 font-mono text-[10px] font-semibold ${color}`}>{role}</span>;
}

export default function UsersDashboardClient({ currentUserId }: { currentUserId: string }) {
  const [users, setUsers] = useState<UserRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [pendingId, setPendingId] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<"ADMIN" | "USER">("USER");
  const [createError, setCreateError] = useState("");

  const loadUsers = useCallback(async () => {
    try {
      const response = await fetch("/api/admin/users", { cache: "no-store" });
      if (!response.ok) throw new Error("Could not load user accounts.");
      setUsers(await response.json() as UserRecord[]);
      setError("");
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load user accounts.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadUsers(), 0);
    return () => window.clearTimeout(timer);
  }, [loadUsers]);

  async function patchUser(user: UserRecord, changes: { isApproved?: boolean; role?: "ADMIN" | "USER" }) {
    setPendingId(user.id);
    setError("");
    try {
      const response = await fetch(`/api/admin/users/${encodeURIComponent(user.id)}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(changes),
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error ?? "Could not update user.");
      await loadUsers();
    } catch (updateError) {
      setError(updateError instanceof Error ? updateError.message : "Could not update user.");
    } finally {
      setPendingId("");
    }
  }

  async function deleteUser(user: UserRecord) {
    if (!window.confirm(`Permanently delete ${user.email}? This cannot be undone.`)) return;
    setPendingId(user.id);
    setError("");
    try {
      const response = await fetch(`/api/admin/users/${encodeURIComponent(user.id)}`, { method: "DELETE" });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error ?? "Could not delete user.");
      await loadUsers();
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : "Could not delete user.");
    } finally {
      setPendingId("");
    }
  }

  async function createUser(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPendingId("create");
    setCreateError("");
    try {
      const response = await fetch("/api/admin/users", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, ...(name ? { name } : {}), password, role }),
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error ?? "Could not create user.");
      setEmail("");
      setName("");
      setPassword("");
      setRole("USER");
      setCreateOpen(false);
      await loadUsers();
    } catch (createFailure) {
      setCreateError(createFailure instanceof Error ? createFailure.message : "Could not create user.");
    } finally {
      setPendingId("");
    }
  }

  return (
    <div>
      <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-emerald-300">Administration</p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight">User management</h1>
          <p className="mt-2 text-sm text-zinc-500">Provision accounts and manage access to the control plane.</p>
        </div>
        <button type="button" onClick={() => { setCreateOpen(true); setCreateError(""); }} className="rounded-lg bg-emerald-400 px-4 py-2.5 text-sm font-semibold text-zinc-950 transition hover:bg-emerald-300">
          + Create User / Admin
        </button>
      </div>

      {error && <p role="alert" className="mb-4 rounded-lg border border-rose-400/20 bg-rose-400/5 px-4 py-3 text-sm text-rose-200">{error}</p>}
      <section className="overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900/45">
        {loading ? (
          <div className="space-y-3 p-5">{[0, 1, 2].map((item) => <div key={item} className="h-10 animate-pulse rounded bg-zinc-800/70" />)}</div>
        ) : users.length === 0 ? (
          <p className="px-5 py-12 text-center text-sm text-zinc-500">No user accounts found.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-left text-xs">
              <thead className="border-b border-zinc-800 bg-zinc-950/40 text-[10px] uppercase tracking-wider text-zinc-600">
                <tr>
                  <th className="px-5 py-3.5 font-medium">User</th>
                  <th className="px-5 py-3.5 font-medium">Role</th>
                  <th className="px-5 py-3.5 font-medium">Access</th>
                  <th className="px-5 py-3.5 font-medium">Projects</th>
                  <th className="px-5 py-3.5 font-medium">Created</th>
                  <th className="px-5 py-3.5 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody>
                {users.map((user) => {
                  const self = user.id === currentUserId;
                  const pending = pendingId === user.id;
                  return (
                    <tr key={user.id} className="border-b border-zinc-800/70 last:border-0">
                      <td className="px-5 py-4">
                        <p className="font-medium text-zinc-200">{user.name || "—"}{self && <span className="ml-2 text-[10px] text-zinc-600">you</span>}</p>
                        <p className="mt-1 text-zinc-500">{user.email}</p>
                      </td>
                      <td className="px-5 py-4"><RoleBadge role={user.role} /></td>
                      <td className="px-5 py-4">
                        <span className={user.isApproved ? "text-emerald-300" : "text-amber-200"}>{user.isApproved ? "Approved" : "Suspended"}</span>
                        {user.role === "DEMO" && user.expiresAt && <p className="mt-1 text-[10px] text-zinc-600">Expires {formatDateTime(user.expiresAt)}</p>}
                      </td>
                      <td className="px-5 py-4 font-mono text-zinc-300">{user._count.projects}</td>
                      <td className="px-5 py-4 text-zinc-500">{formatDate(user.createdAt)}</td>
                      <td className="px-5 py-4">
                        {user.role === "DEMO" ? <span className="text-zinc-600">Temporary</span> : (
                          <div className="flex flex-wrap gap-2">
                            <button type="button" disabled={pending || (self && user.isApproved)} onClick={() => void patchUser(user, { isApproved: !user.isApproved })} className="text-[11px] text-zinc-300 underline decoration-zinc-700 underline-offset-2 hover:text-white disabled:cursor-not-allowed disabled:opacity-40">{user.isApproved ? "Suspend" : "Approve"}</button>
                            <button type="button" disabled={pending || (self && user.role === "ADMIN")} onClick={() => void patchUser(user, { role: user.role === "ADMIN" ? "USER" : "ADMIN" })} className="text-[11px] text-cyan-200 underline decoration-cyan-900 underline-offset-2 hover:text-cyan-100 disabled:cursor-not-allowed disabled:opacity-40">{user.role === "ADMIN" ? "Make user" : "Make admin"}</button>
                            <button type="button" disabled={pending || self} onClick={() => void deleteUser(user)} className="text-[11px] text-rose-300 underline decoration-rose-900 underline-offset-2 hover:text-rose-200 disabled:cursor-not-allowed disabled:opacity-40">Delete</button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <section role="dialog" aria-modal="true" aria-labelledby="create-user-title" className="w-full max-w-md rounded-2xl border border-zinc-700 bg-zinc-900 p-6 shadow-2xl">
            <div className="flex items-start justify-between">
              <div><p className="font-mono text-[10px] uppercase tracking-wider text-emerald-300">Admin tools</p><h2 id="create-user-title" className="mt-1 text-lg font-semibold">Create account</h2></div>
              <button type="button" onClick={() => setCreateOpen(false)} aria-label="Close dialog" className="px-2 text-zinc-500 hover:text-white">✕</button>
            </div>
            <form onSubmit={createUser} className="mt-5 space-y-4">
              {createError && <p role="alert" className="rounded-lg border border-rose-400/20 bg-rose-400/5 p-3 text-xs text-rose-200">{createError}</p>}
              <label className="block text-xs text-zinc-300">Email<input required type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} className={controlClass} /></label>
              <label className="block text-xs text-zinc-300">Name <span className="text-zinc-600">(optional)</span><input value={name} onChange={(event) => setName(event.target.value)} className={controlClass} /></label>
              <label className="block text-xs text-zinc-300">Temporary password<input required type="password" minLength={8} autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} className={controlClass} /></label>
              <label className="block text-xs text-zinc-300">Role<select value={role} onChange={(event) => setRole(event.target.value as "ADMIN" | "USER")} className={controlClass}><option value="USER">User</option><option value="ADMIN">Admin</option></select></label>
              <div className="flex justify-end gap-2 border-t border-zinc-800 pt-4">
                <button type="button" onClick={() => setCreateOpen(false)} className="rounded-lg border border-zinc-700 px-4 py-2 text-sm text-zinc-300 hover:bg-zinc-800">Cancel</button>
                <button type="submit" disabled={pendingId === "create"} className="rounded-lg bg-emerald-400 px-4 py-2 text-sm font-semibold text-zinc-950 hover:bg-emerald-300 disabled:opacity-50">{pendingId === "create" ? "Creating…" : "Create user"}</button>
              </div>
            </form>
          </section>
        </div>
      )}
    </div>
  );
}
