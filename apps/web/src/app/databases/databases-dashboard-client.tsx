"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useSearchParams } from "next/navigation";
import type { FormattedDatabaseInstance } from "@/lib/database-uri";

type DatabaseInstance = FormattedDatabaseInstance;
type ServerNode = {
  id: string;
  name: string;
  status: string;
};
type DatabaseAction = "start" | "stop" | "restart" | "delete";
type DatabaseBusyAction = DatabaseAction | "reveal" | "password-copy" | "adminer";

const fieldClass = "mt-1.5 w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2.5 text-sm text-zinc-100 outline-none placeholder:text-zinc-600 focus:border-emerald-400";
const statusClass: Record<string, string> = {
  RUNNING: "border-emerald-400/20 bg-emerald-400/10 text-emerald-300",
  STOPPED: "border-zinc-700 bg-zinc-800 text-zinc-400",
  PROVISIONING: "border-amber-300/20 bg-amber-300/10 text-amber-200",
  ERROR: "border-rose-300/20 bg-rose-300/10 text-rose-200",
};

function orderedNodes(nodes: ServerNode[]) {
  return [...nodes].sort((first, second) =>
    Number(second.status === "ONLINE") - Number(first.status === "ONLINE")
  );
}

async function getResponseError(response: Response, fallback: string) {
  const result = await response.json().catch(() => null) as { error?: unknown } | null;
  return typeof result?.error === "string"
    ? result.error
    : `${fallback} (HTTP ${response.status}).`;
}

function EyeIcon({ open }: { open: boolean }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" className="h-4 w-4">
      {open ? (
        <>
          <path strokeLinecap="round" strokeLinejoin="round" d="M3 3l18 18M10.6 10.6a2 2 0 002.8 2.8" />
          <path strokeLinecap="round" strokeLinejoin="round" d="M9.9 5.2A10.7 10.7 0 0112 5c5.5 0 9 7 9 7a15.7 15.7 0 01-3.1 3.8M6.2 6.2C3.9 7.7 3 12 3 12s3.5 7 9 7a9.9 9.9 0 004.1-.9" />
        </>
      ) : (
        <>
          <path strokeLinecap="round" strokeLinejoin="round" d="M2.5 12s3.5-7 9.5-7 9.5 7 9.5 7-3.5 7-9.5 7-9.5-7-9.5-7z" />
          <circle cx="12" cy="12" r="2.5" />
        </>
      )}
    </svg>
  );
}

function adminerHref(database: DatabaseInstance) {
  const baseUrl = (process.env.NEXT_PUBLIC_ADMINER_URL || "https://adminer.dragoleo.site").replace(/\/+$/, "");
  const adminerHost = database.host === "127.0.0.1" || database.host === "localhost"
    ? "host.docker.internal"
    : database.host;
  const serverParameter = database.engine === "POSTGRES" ? "pgsql" : "mongo";
  const params = [
    `${serverParameter}=${encodeURIComponent(`${adminerHost}:${database.port}`)}`,
    `username=${encodeURIComponent(database.dbUser)}`,
    `db=${encodeURIComponent(database.dbName)}`,
  ];
  return `${baseUrl}/?${params.join("&")}`;
}

function DatabaseCard({
  database,
  onUpdate,
  onDelete,
}: {
  database: DatabaseInstance;
  onUpdate: (database: DatabaseInstance) => void;
  onDelete: (id: string) => void;
}) {
  const [revealedPassword, setRevealedPassword] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<DatabaseBusyAction | null>(null);
  const [error, setError] = useState("");
  const [passwordCopied, setPasswordCopied] = useState(false);
  const feedbackTimer = useRef<number | null>(null);

  useEffect(() => () => {
    if (feedbackTimer.current !== null) window.clearTimeout(feedbackTimer.current);
  }, []);

  async function fetchDatabasePassword() {
    const response = await fetch(`/api/databases/${encodeURIComponent(database.id)}?reveal=true`, {
      cache: "no-store",
    });
    if (!response.ok) {
      throw new Error(await getResponseError(response, "Could not reveal connection details"));
    }
    const result = await response.json() as { database?: DatabaseInstance };
    if (!result.database) throw new Error("The database response did not include connection details.");
    if (typeof result.database.password !== "string") {
      throw new Error("The database response did not include its password.");
    }
    return result.database.password;
  }

  function scheduleFeedbackReset() {
    if (feedbackTimer.current !== null) window.clearTimeout(feedbackTimer.current);
    feedbackTimer.current = window.setTimeout(() => {
      setPasswordCopied(false);
    }, 1800);
  }

  async function toggleReveal() {
    setError("");
    if (revealedPassword !== null) {
      setRevealedPassword(null);
      setPasswordCopied(false);
      return;
    }

    setBusyAction("reveal");
    try {
      setRevealedPassword(await fetchDatabasePassword());
    } catch (revealError) {
      setError(revealError instanceof Error ? revealError.message : "Could not reveal connection details.");
    } finally {
      setBusyAction(null);
    }
  }

  async function copyPassword() {
    if (revealedPassword === null) return;
    setError("");
    setPasswordCopied(false);
    setBusyAction("password-copy");
    try {
      await navigator.clipboard.writeText(revealedPassword);
      setPasswordCopied(true);
      scheduleFeedbackReset();
    } catch (copyError) {
      setError(copyError instanceof Error ? copyError.message : "Could not copy the database password.");
    } finally {
      setBusyAction(null);
    }
  }

  async function openInAdminer() {
    setError("");
    setBusyAction("adminer");
    try {
      const password = revealedPassword ?? (await fetchDatabasePassword());
      try {
        await navigator.clipboard.writeText(password);
      } catch {
      }
      window.open(adminerHref(database), "_blank", "noopener,noreferrer");
    } catch (openError) {
      setError(
        openError instanceof Error
          ? openError.message
          : "Could not prepare Adminer."
      );
    } finally {
      setBusyAction(null);
    }
  }

  async function runAction(action: Exclude<DatabaseAction, "delete">) {
    setBusyAction(action);
    setError("");
    setRevealedPassword(null);
    try {
      const response = await fetch(`/api/databases/${encodeURIComponent(database.id)}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const result = await response.json().catch(() => null) as {
        database?: DatabaseInstance;
        error?: string;
      } | null;
      if (!response.ok || !result?.database) {
        throw new Error(result?.error ?? `Could not ${action} database (HTTP ${response.status}).`);
      }
      onUpdate(result.database);
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : `Could not ${action} database.`);
    } finally {
      setBusyAction(null);
    }
  }

  async function deleteDatabase() {
    const confirmed = window.confirm(
      `Delete "${database.name}"? The persistent Docker volume and all database data will be permanently destroyed.`
    );
    if (!confirmed) return;

    setBusyAction("delete");
    setError("");
    setRevealedPassword(null);
    try {
      const response = await fetch(`/api/databases/${encodeURIComponent(database.id)}`, {
        method: "DELETE",
      });
      const result = await response.json().catch(() => null) as { error?: string; ok?: boolean } | null;
      if (!response.ok || !result?.ok) {
        throw new Error(result?.error ?? `Could not delete database (HTTP ${response.status}).`);
      }
      onDelete(database.id);
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : "Could not delete database.");
      setBusyAction(null);
    }
  }

  const busy = busyAction !== null;
  const hasContainer = Boolean(database.containerId);
  const isRunning = database.status === "RUNNING";
  const engineLabel = database.engine === "POSTGRES" ? "PostgreSQL 16" : "MongoDB 7";

  return (
    <article className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-5 transition hover:border-zinc-700 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 items-start gap-3">
          <span className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${database.status === "RUNNING" ? "bg-emerald-400 shadow-[0_0_12px_rgba(52,211,153,0.5)]" : database.status === "PROVISIONING" ? "animate-pulse bg-amber-300" : database.status === "ERROR" ? "bg-rose-400" : "bg-zinc-600"}`} />
          <div className="min-w-0">
            <h2 className="truncate text-base font-semibold text-zinc-100">{database.name}</h2>
            <p className="mt-1 font-mono text-[11px] text-zinc-500">{database.nodeName} · {database.host}:{database.port}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-full border border-cyan-300/20 bg-cyan-300/10 px-2.5 py-1 font-mono text-[10px] font-semibold text-cyan-200">
              {engineLabel}
            </span>
            {database.engine === "MONGO" && (
              <span className="rounded-full border border-zinc-700 bg-zinc-800 px-2.5 py-1 font-mono text-[10px] font-semibold text-zinc-400">
                PostgreSQL only in v1
              </span>
            )}
          </div>
          <span className={`rounded-full border px-2.5 py-1 font-mono text-[10px] font-semibold ${statusClass[database.status] ?? "border-zinc-700 bg-zinc-800 text-zinc-400"}`}>
            {database.status}
          </span>
        </div>
      </div>

      <dl className="mt-5 grid grid-cols-1 gap-3 border-t border-zinc-800 pt-4 text-xs sm:grid-cols-3">
        <div className="min-w-0">
          <dt className="text-[10px] uppercase tracking-wider text-zinc-600">Database</dt>
          <dd className="mt-1 truncate font-mono text-zinc-300" title={database.dbName}>{database.dbName}</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-[10px] uppercase tracking-wider text-zinc-600">User</dt>
          <dd className="mt-1 truncate font-mono text-zinc-300" title={database.dbUser}>{database.dbUser}</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-[10px] uppercase tracking-wider text-zinc-600">Password</dt>
          <dd className="mt-1 flex min-w-0 items-center gap-2">
            <code className="min-w-0 break-all font-mono text-zinc-300">{revealedPassword ?? "********"}</code>
            <button
              type="button"
              disabled={busy}
              onClick={() => void toggleReveal()}
              className="inline-flex shrink-0 items-center gap-1 text-[11px] text-zinc-400 transition hover:text-zinc-100 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <EyeIcon open={revealedPassword !== null} />
              {revealedPassword !== null ? "Hide" : "Reveal"}
            </button>
            {revealedPassword !== null && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void copyPassword()}
                className="shrink-0 text-[11px] font-medium text-emerald-300 transition hover:text-emerald-200 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {passwordCopied ? "Copied!" : "Copy"}
              </button>
            )}
          </dd>
        </div>
      </dl>

      {error && <p role="alert" className="mt-3 rounded-lg border border-rose-400/20 bg-rose-400/5 px-3 py-2 text-xs text-rose-200">{error}</p>}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        {database.engine === "POSTGRES" && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void openInAdminer()}
            className="rounded-lg border border-cyan-300/20 bg-cyan-300/[0.06] px-3 py-2 text-xs font-medium text-cyan-200 transition hover:bg-cyan-300/10 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Open in Adminer
          </button>
        )}
        <button
          type="button"
          disabled={busy || !hasContainer || isRunning}
          onClick={() => void runAction("start")}
          className="rounded-lg border border-zinc-700 px-3 py-2 text-xs font-medium text-zinc-300 transition hover:border-zinc-500 hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {busyAction === "start" ? "Starting…" : "Start"}
        </button>
        <button
          type="button"
          disabled={busy || !hasContainer || !isRunning}
          onClick={() => void runAction("stop")}
          className="rounded-lg border border-zinc-700 px-3 py-2 text-xs font-medium text-zinc-300 transition hover:border-zinc-500 hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {busyAction === "stop" ? "Stopping…" : "Stop"}
        </button>
        <button
          type="button"
          disabled={busy || !hasContainer}
          onClick={() => void runAction("restart")}
          className="rounded-lg border border-zinc-700 px-3 py-2 text-xs font-medium text-zinc-300 transition hover:border-zinc-500 hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {busyAction === "restart" ? "Restarting…" : "Restart"}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void deleteDatabase()}
          className="ml-auto rounded-lg border border-rose-400/20 px-3 py-2 text-xs font-medium text-rose-300 transition hover:bg-rose-400/10 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {busyAction === "delete" ? "Deleting…" : "Delete"}
        </button>
      </div>
    </article>
  );
}

function CreateDatabaseModal({
  nodes,
  workspaceId,
  initialNodeId,
  onClose,
  onCreated,
}: {
  nodes: ServerNode[];
  workspaceId: string;
  initialNodeId: string;
  onClose: () => void;
  onCreated: () => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [dbName, setDbName] = useState("");
  const [nodeId, setNodeId] = useState(
    () =>
      initialNodeId ||
      nodes.find((node) => node.status === "ONLINE")?.id ||
      nodes.find((node) => node.status !== "OFFLINE")?.id ||
      "",
  );
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState("");
  const availableNodes = orderedNodes(nodes).filter((node) => node.status !== "OFFLINE");
  const selectedNodeId = availableNodes.some((node) => node.id === nodeId)
    ? nodeId
    : availableNodes.find((node) => node.status === "ONLINE")?.id ?? availableNodes[0]?.id ?? "";

  async function createDatabase(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setFormError("");
    try {
      const response = await fetch("/api/databases", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name,
          engine: "POSTGRES",
          nodeId: selectedNodeId,
          ...(workspaceId ? { workspaceId } : {}),
          ...(dbName.trim() ? { dbName: dbName.trim() } : {}),
        }),
      });
      const result = await response.json().catch(() => null) as {
        database?: DatabaseInstance;
        error?: string;
      } | null;
      if (!response.ok || !result?.database) {
        throw new Error(result?.error ?? `Could not provision database (HTTP ${response.status}).`);
      }
      await onCreated();
      onClose();
    } catch (createError) {
      setFormError(createError instanceof Error ? createError.message : "Could not provision database.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/70 p-4 backdrop-blur-sm sm:items-center">
      <section role="dialog" aria-modal="true" aria-labelledby="new-database-title" className="my-4 w-full max-w-xl rounded-2xl border border-zinc-700 bg-zinc-900 shadow-2xl">
        <div className="flex items-start justify-between border-b border-zinc-800 px-5 py-4 sm:px-7">
          <div>
            <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-cyan-300">Managed infrastructure</p>
            <h2 id="new-database-title" className="mt-1 text-lg font-semibold">Create a database</h2>
          </div>
          <button type="button" disabled={submitting} onClick={onClose} aria-label="Close dialog" className="rounded-md px-2 py-1 text-zinc-500 hover:bg-zinc-800 hover:text-white disabled:opacity-40">✕</button>
        </div>
        <form onSubmit={createDatabase} className="space-y-5 p-5 sm:p-7">
          {formError && <p role="alert" className="rounded-lg border border-rose-400/20 bg-rose-400/5 px-3 py-2 text-sm text-rose-200">{formError}</p>}
          {workspaceId && (
            <p className="rounded-lg border border-cyan-300/15 bg-cyan-300/5 px-3 py-2 text-xs text-cyan-200">
              Creating for workspace <span className="font-mono">{workspaceId}</span>
            </p>
          )}

          <fieldset>
            <legend className="text-xs font-medium text-zinc-300">Database engine</legend>
            <div className="mt-2 rounded-xl border border-emerald-400/50 bg-emerald-400/[0.07] p-3.5">
              <span className="block text-sm font-medium text-zinc-100">PostgreSQL 16</span>
              <span className="mt-1 block text-[11px] text-zinc-500">Relational database</span>
            </div>
          </fieldset>

          <label className="block text-xs font-medium text-zinc-300">
            Instance name
            <input
              required
              minLength={2}
              maxLength={40}
              pattern="[a-z0-9-]+"
              title="Use lowercase letters, numbers, and hyphens only."
              value={name}
              onChange={(event) => setName(event.target.value)}
              className={fieldClass}
              placeholder="olivia-analytics"
              disabled={submitting}
            />
            <span className="mt-1 block text-[11px] text-zinc-600">Lowercase letters, numbers, and hyphens.</span>
          </label>

          <label className="block text-xs font-medium text-zinc-300">
            Database name <span className="font-normal text-zinc-600">(optional)</span>
            <input
              maxLength={32}
              pattern="[A-Za-z0-9_]+"
              title="Use letters, numbers, and underscores only."
              value={dbName}
              onChange={(event) => setDbName(event.target.value)}
              className={fieldClass}
              placeholder={name ? name.replace(/-/g, "_") : "Defaults from instance name"}
              disabled={submitting}
            />
            <span className="mt-1 block text-[11px] text-zinc-600">Leave blank to use {name ? <code className="font-mono text-zinc-400">{name.replace(/-/g, "_")}</code> : "the instance name with hyphens replaced by underscores"}.</span>
          </label>

          <label className="block text-xs font-medium text-zinc-300">
            Target server node
            <select
              required
              value={selectedNodeId}
              onChange={(event) => setNodeId(event.target.value)}
              className={fieldClass}
              disabled={submitting || availableNodes.length === 0 || Boolean(initialNodeId)}
            >
              <option value="">Select a node</option>
              {availableNodes.map((node) => (
                <option key={node.id} value={node.id}>{node.name} · {node.status}</option>
              ))}
            </select>
            <span className="mt-1 block text-[11px] text-zinc-600">Online nodes are listed first.</span>
          </label>

          {availableNodes.length === 0 && <p className="text-xs text-amber-200">Connect an online or degraded server node before creating a database.</p>}

          {submitting && (
            <div role="status" className="flex gap-3 rounded-xl border border-cyan-300/20 bg-cyan-300/[0.06] p-3.5">
              <span className="mt-0.5 h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-cyan-200/30 border-t-cyan-200" />
              <div>
                <p className="text-xs font-medium text-cyan-100">Provisioning your database…</p>
                <p className="mt-1 text-[11px] leading-5 text-zinc-400">Cold image pulls can take 30–60 seconds. Keep this window open while the server is prepared.</p>
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 border-t border-zinc-800 pt-4">
            <button type="button" disabled={submitting} onClick={onClose} className="rounded-lg border border-zinc-700 px-4 py-2.5 text-sm text-zinc-300 transition hover:bg-zinc-800 disabled:opacity-40">Cancel</button>
            <button type="submit" disabled={submitting || !selectedNodeId || availableNodes.length === 0} className="rounded-lg bg-emerald-400 px-4 py-2.5 text-sm font-semibold text-zinc-950 transition hover:bg-emerald-300 disabled:cursor-not-allowed disabled:opacity-50">
              {submitting ? "Provisioning…" : "Create database"}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}

export default function DatabasesDashboardClient() {
  const searchParams = useSearchParams();
  const workspaceId = searchParams.get("workspaceId") ?? "";
  const [databases, setDatabases] = useState<DatabaseInstance[]>([]);
  const [nodes, setNodes] = useState<ServerNode[]>([]);
  const [workspaceNodeId, setWorkspaceNodeId] = useState("");
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState("");
  const [modalOpen, setModalOpen] = useState(false);

  const loadData = useCallback(async () => {
    setPageError("");
    try {
      const [databasesResponse, nodesResponse, workspaceResponse] = await Promise.all([
        fetch("/api/databases", { cache: "no-store" }),
        fetch("/api/nodes", { cache: "no-store" }),
        workspaceId
          ? fetch(`/api/workspaces/${encodeURIComponent(workspaceId)}`, { cache: "no-store" })
          : Promise.resolve(null),
      ]);
      if (!databasesResponse.ok) {
        throw new Error(await getResponseError(databasesResponse, "Could not load managed databases"));
      }
      if (!nodesResponse.ok) {
        throw new Error(await getResponseError(nodesResponse, "Could not load server nodes"));
      }
      const [databaseResult, nodeResult] = await Promise.all([
        databasesResponse.json() as Promise<{ databases: DatabaseInstance[] }>,
        nodesResponse.json() as Promise<ServerNode[]>,
      ]);
      if (workspaceResponse) {
        if (workspaceResponse.ok) {
          const workspaceResult = await workspaceResponse.json() as { workspace?: { node: ServerNode } };
          setWorkspaceNodeId(workspaceResult.workspace?.node.id ?? "");
        } else {
          setWorkspaceNodeId("");
        }
      }
      const sortedNodes = orderedNodes(nodeResult);
      setDatabases(databaseResult.databases);
      setNodes(sortedNodes);
    } catch (loadError) {
      setPageError(loadError instanceof Error ? loadError.message : "Could not load managed databases.");
    } finally {
      setLoading(false);
    }
  }, [workspaceId]);

  useEffect(() => {
    const initialLoad = window.setTimeout(() => void loadData(), 0);
    return () => window.clearTimeout(initialLoad);
  }, [loadData]);

  function updateDatabase(updatedDatabase: DatabaseInstance) {
    setDatabases((current) => current.map((database) =>
      database.id === updatedDatabase.id ? updatedDatabase : database
    ));
  }

  function deleteDatabase(id: string) {
    setDatabases((current) => current.filter((database) => database.id !== id));
  }

  return (
    <div>
      <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-cyan-300">Infrastructure</p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight">Managed databases</h1>
          <p className="mt-2 text-sm text-zinc-500">Persistent database instances running on your server nodes.</p>
        </div>
        <button
          type="button"
          onClick={() => setModalOpen(true)}
          className="rounded-lg bg-emerald-400 px-4 py-2.5 text-sm font-semibold text-zinc-950 transition hover:bg-emerald-300"
        >
          <span className="mr-2 text-base">+</span> New Database
        </button>
      </div>

      <div className="mb-4 flex items-center justify-between text-xs text-zinc-500">
        <span>{databases.length} {databases.length === 1 ? "database" : "databases"}</span>
        <button type="button" onClick={() => void loadData()} className="transition hover:text-zinc-200">Refresh now</button>
      </div>

      {pageError && (
        <div role="alert" className="mb-5 rounded-xl border border-rose-400/20 bg-rose-400/5 px-4 py-3 text-sm text-rose-200">
          {pageError}
          <button type="button" onClick={() => void loadData()} className="ml-3 underline underline-offset-2">Retry</button>
        </div>
      )}

      {loading ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2].map((item) => <div key={item} className="h-80 animate-pulse rounded-2xl border border-zinc-800 bg-zinc-900/50" />)}
        </div>
      ) : databases.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-zinc-700 bg-zinc-900/30 px-6 py-16 text-center">
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-zinc-700 bg-zinc-900 font-mono text-xl text-cyan-300">▤</span>
          <h2 className="mt-5 text-lg font-semibold">No managed databases yet</h2>
          <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-zinc-500">Create a persistent PostgreSQL or MongoDB instance on one of your server nodes.</p>
          <button type="button" onClick={() => setModalOpen(true)} className="mt-6 rounded-lg border border-emerald-400/30 bg-emerald-400/10 px-4 py-2.5 text-sm font-medium text-emerald-200 transition hover:bg-emerald-400/15">
            Create your first database
          </button>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {databases.map((database) => (
            <DatabaseCard
              key={database.id}
              database={database}
              onUpdate={updateDatabase}
              onDelete={deleteDatabase}
            />
          ))}
        </div>
      )}

      {modalOpen && (
        <CreateDatabaseModal
          nodes={nodes}
          workspaceId={workspaceId}
          initialNodeId={workspaceNodeId}
          onClose={() => setModalOpen(false)}
          onCreated={loadData}
        />
      )}
    </div>
  );
}
