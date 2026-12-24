"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent, type MouseEvent } from "react";
import { useRouter } from "next/navigation";
import { UpdateWorkspaceSchema } from "@olivia/shared";

type Deployment = { status: string };
type Project = {
  id: string;
  name: string;
  slug: string;
  dnsName: string | null;
  containerPort: number;
  deployments: Deployment[];
};
type Database = { id: string; name: string; engine: string; hostPort: number; status: string };
type Workspace = {
  id: string;
  name: string;
  description: string | null;
  slug: string;
  networkName: string;
  node: { id: string; name: string; status: string };
  projects: Project[];
  databases: Database[];
};

const inputClass =
  "mt-1.5 w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2.5 text-sm text-zinc-100 outline-none focus:border-emerald-400";

const statusClass: Record<string, string> = {
  QUEUED: "border-amber-300/20 bg-amber-300/10 text-amber-200",
  BUILDING: "border-cyan-300/20 bg-cyan-300/10 text-cyan-200",
  DEPLOYING: "border-violet-300/20 bg-violet-300/10 text-violet-200",
  LIVE: "border-emerald-300/20 bg-emerald-300/10 text-emerald-200",
  FAILED: "border-rose-300/20 bg-rose-300/10 text-rose-200",
};

export default function WorkspaceDetailClient({ workspaceId }: { workspaceId: string }) {
  const router = useRouter();
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [addServiceOpen, setAddServiceOpen] = useState(false);
  const [creatingService, setCreatingService] = useState(false);
  const [serviceError, setServiceError] = useState("");
  const [serviceName, setServiceName] = useState("");
  const [dnsName, setDnsName] = useState("");
  const [repoUrl, setRepoUrl] = useState("");
  const [branch, setBranch] = useState("main");
  const [subpath, setSubpath] = useState("");
  const [subdomain, setSubdomain] = useState("");
  const [containerPort, setContainerPort] = useState("3000");
  const [addDatabaseOpen, setAddDatabaseOpen] = useState(false);
  const [creatingDatabase, setCreatingDatabase] = useState(false);
  const [databaseError, setDatabaseError] = useState("");
  const [databaseName, setDatabaseName] = useState("");
  const [dbName, setDbName] = useState("");

  const loadWorkspace = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch(`/api/workspaces/${encodeURIComponent(workspaceId)}`, { cache: "no-store" });
      const result = await response.json().catch(() => null) as { workspace?: Workspace; error?: string } | null;
      if (!response.ok || !result?.workspace) throw new Error(result?.error ?? "Could not load workspace.");
      setWorkspace(result.workspace);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load workspace.");
    } finally {
      setLoading(false);
    }
  }, [workspaceId]);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadWorkspace(), 0);
    return () => window.clearTimeout(timer);
  }, [loadWorkspace]);

  useEffect(() => {
    if (!addServiceOpen && !addDatabaseOpen) return;
    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape" && !creatingService && !creatingDatabase) {
        setAddServiceOpen(false);
        setAddDatabaseOpen(false);
      }
    }
    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, [addServiceOpen, addDatabaseOpen, creatingService, creatingDatabase]);

  function closeServiceModal(event?: MouseEvent<HTMLDivElement>) {
    if (event && event.target !== event.currentTarget) return;
    if (creatingService) return;
    setAddServiceOpen(false);
    setServiceError("");
  }

  function closeDatabaseModal(event?: MouseEvent<HTMLDivElement>) {
    if (event && event.target !== event.currentTarget) return;
    if (creatingDatabase) return;
    setAddDatabaseOpen(false);
    setDatabaseError("");
  }

  async function createService(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!workspace) return;
    setCreatingService(true);
    setServiceError("");
    try {
      const response = await fetch("/api/projects", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: serviceName.trim(),
          dnsName: dnsName.trim().toLowerCase(),
          repoUrl: repoUrl.trim(),
          branch: branch.trim() || "main",
          ...(subpath.trim() ? { subpath: subpath.trim() } : {}),
          subdomain: subdomain.trim(),
          containerPort: Number(containerPort),
          nodeId: workspace.node.id,
          workspaceId: workspace.id,
          envVars: {},
          databaseLinks: [],
        }),
      });
      const result = await response.json().catch(() => null) as { project?: { id: string }; error?: string } | null;
      if (!response.ok || !result?.project?.id) {
        throw new Error(result?.error ?? "Could not create service.");
      }
      setAddServiceOpen(false);
      setServiceName("");
      setDnsName("");
      setRepoUrl("");
      setBranch("main");
      setSubpath("");
      setSubdomain("");
      setContainerPort("3000");
      await loadWorkspace();
    } catch (createError) {
      setServiceError(createError instanceof Error ? createError.message : "Could not create service.");
    } finally {
      setCreatingService(false);
    }
  }

  async function createDatabase(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!workspace) return;
    setCreatingDatabase(true);
    setDatabaseError("");
    try {
      const response = await fetch("/api/databases", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: databaseName.trim(),
          engine: "POSTGRES",
          nodeId: workspace.node.id,
          workspaceId: workspace.id,
          ...(dbName.trim() ? { dbName: dbName.trim() } : {}),
        }),
      });
      const result = await response.json().catch(() => null) as { database?: { id: string }; error?: string } | null;
      if (!response.ok || !result?.database?.id) {
        throw new Error(result?.error ?? "Could not create database.");
      }
      setAddDatabaseOpen(false);
      setDatabaseName("");
      setDbName("");
      await loadWorkspace();
    } catch (createError) {
      setDatabaseError(createError instanceof Error ? createError.message : "Could not create database.");
    } finally {
      setCreatingDatabase(false);
    }
  }

  function openEditor() {
    if (!workspace) return;
    setName(workspace.name);
    setDescription(workspace.description ?? "");
    setFormError("");
    setEditing(true);
  }

  async function saveWorkspace(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setFormError("");
    const parsed = UpdateWorkspaceSchema.safeParse({
      name,
      description: description.trim() ? description.trim() : null,
    });
    if (!parsed.success) {
      setFormError(parsed.error.issues[0]?.message ?? "Invalid workspace details.");
      setSaving(false);
      return;
    }
    try {
      const response = await fetch(`/api/workspaces/${encodeURIComponent(workspaceId)}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(parsed.data),
      });
      const result = await response.json().catch(() => null) as { error?: string } | null;
      if (!response.ok) throw new Error(result?.error ?? "Could not update workspace.");
      setEditing(false);
      await loadWorkspace();
    } catch (saveError) {
      setFormError(saveError instanceof Error ? saveError.message : "Could not update workspace.");
    } finally {
      setSaving(false);
    }
  }

  async function deleteWorkspace() {
    setDeleting(true);
    setFormError("");
    try {
      const response = await fetch(`/api/workspaces/${encodeURIComponent(workspaceId)}`, { method: "DELETE" });
      const result = await response.json().catch(() => null) as { error?: string } | null;
      if (!response.ok) throw new Error(result?.error ?? "Could not delete workspace.");
      router.push("/workspaces");
      router.refresh();
    } catch (deleteError) {
      setFormError(deleteError instanceof Error ? deleteError.message : "Could not delete workspace.");
      setDeleting(false);
    }
  }

  if (loading) return <div className="h-64 animate-pulse rounded-2xl border border-zinc-800 bg-zinc-900/50" />;
  if (!workspace) {
    return (
      <div className="rounded-2xl border border-zinc-800 bg-zinc-900/40 p-8">
        <p className="text-sm text-rose-200">{error || "Workspace unavailable."}</p>
        <Link href="/workspaces" className="mt-4 inline-block text-sm text-emerald-300">Back to workspaces</Link>
      </div>
    );
  }

  return (
    <div>
      <Link href="/workspaces" className="text-xs text-zinc-500 hover:text-zinc-300">← All workspaces</Link>
      <div className="mt-4 flex flex-wrap items-start justify-between gap-5">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">{workspace.name}</h1>
          <p className="mt-2 max-w-2xl text-sm text-zinc-500">{workspace.description || "No description"}</p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className="rounded-full border border-cyan-300/20 bg-cyan-300/10 px-2.5 py-1 font-mono text-[10px] text-cyan-200">{workspace.networkName}</span>
            <span className="text-xs text-zinc-500">{workspace.node.name} · {workspace.node.status}</span>
          </div>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={openEditor} className="rounded-lg border border-zinc-700 px-3 py-2 text-xs font-medium text-zinc-300 hover:bg-zinc-900">Edit</button>
          <button type="button" onClick={() => { setFormError(""); setDeleteOpen(true); }} className="rounded-lg border border-rose-400/20 px-3 py-2 text-xs font-medium text-rose-300 hover:bg-rose-400/10">Delete</button>
        </div>
      </div>

      {error && <p role="alert" className="mt-4 rounded-lg border border-rose-400/20 bg-rose-400/5 px-3 py-2 text-sm text-rose-200">{error}</p>}

      {editing && (
        <form onSubmit={saveWorkspace} className="mt-6 grid gap-4 rounded-2xl border border-zinc-800 bg-zinc-900/45 p-5 sm:grid-cols-2">
          {formError && <p role="alert" className="sm:col-span-2 text-sm text-rose-300">{formError}</p>}
          <label className="text-xs font-medium text-zinc-300">Name
            <input required value={name} onChange={(event) => setName(event.target.value)} className={inputClass} />
          </label>
          <label className="text-xs font-medium text-zinc-300">Description
            <input value={description} onChange={(event) => setDescription(event.target.value)} className={inputClass} />
          </label>
          <div className="flex justify-end gap-2 sm:col-span-2">
            <button type="button" onClick={() => setEditing(false)} className="rounded-lg border border-zinc-700 px-3 py-2 text-xs text-zinc-400">Cancel</button>
            <button type="submit" disabled={saving} className="rounded-lg bg-emerald-400 px-3 py-2 text-xs font-semibold text-zinc-950 disabled:opacity-50">{saving ? "Saving..." : "Save"}</button>
          </div>
        </form>
      )}

      <section className="mt-7 overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900/45">
        <div className="flex items-center justify-between gap-3 border-b border-zinc-800 px-5 py-4">
          <h2 className="text-sm font-semibold">Services (Projects)</h2>
          <button
            type="button"
            onClick={() => { setServiceError(""); setAddServiceOpen(true); }}
            className="rounded-lg border border-emerald-400/20 bg-emerald-400/10 px-3 py-2 text-xs font-medium text-emerald-300 hover:bg-emerald-400/15"
          >
            + Add Service
          </button>
        </div>
        {workspace.projects.length === 0 ? (
          <p className="px-5 py-8 text-sm text-zinc-500">No projects belong to this workspace.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[700px] text-left text-xs">
              <thead className="text-[10px] uppercase tracking-wider text-zinc-600">
                <tr><th className="px-5 py-3 font-medium">Project</th><th className="px-5 py-3 font-medium">Internal DNS</th><th className="px-5 py-3 font-medium">Port</th><th className="px-5 py-3 font-medium">Status</th><th className="px-5 py-3"></th></tr>
              </thead>
              <tbody>
                {workspace.projects.map((project) => {
                  const status = project.deployments[0]?.status ?? "NOT DEPLOYED";
                  return (
                    <tr key={project.id} className="border-t border-zinc-800/70">
                      <td className="px-5 py-3"><p className="font-medium text-zinc-200">{project.name}</p><p className="mt-1 font-mono text-[10px] text-zinc-600">{project.slug}</p></td>
                      <td className="px-5 py-3 font-mono text-cyan-300">{project.dnsName ?? project.slug}</td>
                      <td className="px-5 py-3 font-mono text-zinc-400">{project.containerPort}</td>
                      <td className="px-5 py-3"><span className={`inline-flex rounded-full border px-2.5 py-1 font-mono text-[10px] ${statusClass[status] ?? "border-zinc-700 bg-zinc-800 text-zinc-400"}`}>{status}</span></td>
                      <td className="px-5 py-3 text-right"><Link href={`/dashboard/projects/${encodeURIComponent(project.id)}`} className="text-emerald-300 hover:text-emerald-200">Open</Link></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="mt-6 overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900/45">
        <div className="flex items-center justify-between gap-3 border-b border-zinc-800 px-5 py-4">
          <h2 className="text-sm font-semibold">Databases</h2>
          <button
            type="button"
            onClick={() => { setDatabaseError(""); setAddDatabaseOpen(true); }}
            className="rounded-lg border border-cyan-300/20 bg-cyan-300/10 px-3 py-2 text-xs font-medium text-cyan-200 hover:bg-cyan-300/15"
          >
            + Add Database
          </button>
        </div>
        {workspace.databases.length === 0 ? (
          <p className="px-5 py-8 text-sm text-zinc-500">No databases are attached to this workspace.</p>
        ) : (
          <div className="divide-y divide-zinc-800/70">
            {workspace.databases.map((database) => (
              <div key={database.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 text-xs">
                <div><p className="font-medium text-zinc-200">{database.name}</p><p className="mt-1 text-zinc-600">{database.engine}</p></div>
                <div className="flex gap-4 font-mono text-zinc-400"><span>Port {database.hostPort}</span><span>{database.status}</span></div>
              </div>
            ))}
          </div>
        )}
      </section>

      {addServiceOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/70 p-4 backdrop-blur-sm sm:items-center"
          onMouseDown={closeServiceModal}
        >
          <section role="dialog" aria-modal="true" aria-labelledby="add-service-title" className="my-4 w-full max-w-2xl rounded-2xl border border-zinc-700 bg-zinc-900 shadow-2xl">
            <div className="flex items-start justify-between border-b border-zinc-800 px-5 py-4 sm:px-7">
              <div>
                <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-emerald-300">Workspace service</p>
                <h2 id="add-service-title" className="mt-1 text-lg font-semibold">Add a service</h2>
                <p className="mt-2 text-[11px] text-zinc-500">
                  Workspace <span className="font-mono text-zinc-400">{workspace.id}</span>
                  {" · "}Node <span className="font-mono text-zinc-400">{workspace.node.name}</span>
                </p>
              </div>
              <button type="button" disabled={creatingService} onClick={() => closeServiceModal()} aria-label="Close dialog" className="rounded-md px-2 py-1 text-zinc-500 hover:bg-zinc-800 hover:text-white disabled:opacity-40">✕</button>
            </div>
            <form onSubmit={createService} className="space-y-4 p-5 sm:p-7">
              {serviceError && <p role="alert" className="rounded-lg border border-rose-400/20 bg-rose-400/5 px-3 py-2 text-sm text-rose-200">{serviceError}</p>}
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block text-xs font-medium text-zinc-300">Project name
                  <input required minLength={1} value={serviceName} onChange={(event) => setServiceName(event.target.value)} className={inputClass} placeholder="API service" />
                </label>
                <label className="block text-xs font-medium text-zinc-300">Internal DNS name
                  <input required pattern="[a-z0-9]([a-z0-9-]*[a-z0-9])?" value={dnsName} onChange={(event) => setDnsName(event.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""))} className={`${inputClass} font-mono`} placeholder="api" />
                </label>
              </div>
              <label className="block text-xs font-medium text-zinc-300">Git repository URL
                <input required type="url" value={repoUrl} onChange={(event) => setRepoUrl(event.target.value)} className={inputClass} placeholder="https://github.com/acme/api" />
              </label>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block text-xs font-medium text-zinc-300">Branch
                  <input required value={branch} onChange={(event) => setBranch(event.target.value)} className={inputClass} />
                </label>
                <label className="block text-xs font-medium text-zinc-300">Subpath <span className="text-zinc-600">(optional)</span>
                  <input value={subpath} onChange={(event) => setSubpath(event.target.value)} className={inputClass} placeholder="apps/api" />
                </label>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block text-xs font-medium text-zinc-300">Subdomain
                  <input required value={subdomain} onChange={(event) => setSubdomain(event.target.value)} className={inputClass} placeholder="api" />
                </label>
                <label className="block text-xs font-medium text-zinc-300">Container port
                  <input required type="number" min="1" max="65535" value={containerPort} onChange={(event) => setContainerPort(event.target.value)} className={inputClass} />
                </label>
              </div>
              <div className="flex justify-end gap-2 border-t border-zinc-800 pt-4">
                <button type="button" disabled={creatingService} onClick={() => closeServiceModal()} className="rounded-lg border border-zinc-700 px-4 py-2.5 text-sm text-zinc-300 hover:bg-zinc-800 disabled:opacity-40">Cancel</button>
                <button type="submit" disabled={creatingService} className="rounded-lg bg-emerald-400 px-4 py-2.5 text-sm font-semibold text-zinc-950 disabled:cursor-not-allowed disabled:opacity-50">{creatingService ? "Creating…" : "Create Service"}</button>
              </div>
            </form>
          </section>
        </div>
      )}

      {addDatabaseOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/70 p-4 backdrop-blur-sm sm:items-center"
          onMouseDown={closeDatabaseModal}
        >
          <section role="dialog" aria-modal="true" aria-labelledby="add-database-title" className="my-4 w-full max-w-xl rounded-2xl border border-zinc-700 bg-zinc-900 shadow-2xl">
            <div className="flex items-start justify-between border-b border-zinc-800 px-5 py-4 sm:px-7">
              <div>
                <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-cyan-300">Managed infrastructure</p>
                <h2 id="add-database-title" className="mt-1 text-lg font-semibold">Add a PostgreSQL database</h2>
                <p className="mt-2 text-[11px] text-zinc-500">
                  Workspace <span className="font-mono text-zinc-400">{workspace.id}</span>
                  {" · "}Node <span className="font-mono text-zinc-400">{workspace.node.name}</span>
                </p>
              </div>
              <button type="button" disabled={creatingDatabase} onClick={() => closeDatabaseModal()} aria-label="Close dialog" className="rounded-md px-2 py-1 text-zinc-500 hover:bg-zinc-800 hover:text-white disabled:opacity-40">✕</button>
            </div>
            <form onSubmit={createDatabase} className="space-y-5 p-5 sm:p-7">
              {databaseError && <p role="alert" className="rounded-lg border border-rose-400/20 bg-rose-400/5 px-3 py-2 text-sm text-rose-200">{databaseError}</p>}
              <fieldset>
                <legend className="text-xs font-medium text-zinc-300">Database engine</legend>
                <div className="mt-2 rounded-xl border border-emerald-400/50 bg-emerald-400/[0.07] p-3.5">
                  <span className="block text-sm font-medium text-zinc-100">PostgreSQL 16</span>
                  <span className="mt-1 block text-[11px] text-zinc-500">Relational database</span>
                </div>
              </fieldset>
              <label className="block text-xs font-medium text-zinc-300">Instance name
                <input required minLength={2} maxLength={40} pattern="[a-z0-9-]+" value={databaseName} onChange={(event) => setDatabaseName(event.target.value)} className={inputClass} placeholder="olivia-analytics" />
                <span className="mt-1 block text-[11px] text-zinc-600">Lowercase letters, numbers, and hyphens.</span>
              </label>
              <label className="block text-xs font-medium text-zinc-300">Database name <span className="text-zinc-600">(optional)</span>
                <input maxLength={32} pattern="[A-Za-z0-9_]+" value={dbName} onChange={(event) => setDbName(event.target.value)} className={inputClass} placeholder={databaseName ? databaseName.replace(/-/g, "_") : "Defaults from instance name"} />
              </label>
              {creatingDatabase && (
                <div role="status" className="flex gap-3 rounded-xl border border-cyan-300/20 bg-cyan-300/[0.06] p-3.5">
                  <span className="mt-0.5 h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-cyan-200/30 border-t-cyan-200" />
                  <div>
                    <p className="text-xs font-medium text-cyan-100">Provisioning your database…</p>
                    <p className="mt-1 text-[11px] leading-5 text-zinc-400">Keep this window open while the server is prepared.</p>
                  </div>
                </div>
              )}
              <div className="flex justify-end gap-2 border-t border-zinc-800 pt-4">
                <button type="button" disabled={creatingDatabase} onClick={() => closeDatabaseModal()} className="rounded-lg border border-zinc-700 px-4 py-2.5 text-sm text-zinc-300 hover:bg-zinc-800 disabled:opacity-40">Cancel</button>
                <button type="submit" disabled={creatingDatabase} className="rounded-lg bg-emerald-400 px-4 py-2.5 text-sm font-semibold text-zinc-950 disabled:cursor-not-allowed disabled:opacity-50">{creatingDatabase ? "Provisioning…" : "Create database"}</button>
              </div>
            </form>
          </section>
        </div>
      )}

      {deleteOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <section role="dialog" aria-modal="true" aria-labelledby="delete-workspace-title" className="w-full max-w-md rounded-2xl border border-zinc-700 bg-zinc-900 p-6">
            <h2 id="delete-workspace-title" className="text-lg font-semibold">Delete workspace</h2>
            <p className="mt-2 text-sm leading-6 text-zinc-400">This will tear down child containers and remove the Docker network. Workspace projects and databases may become unavailable.</p>
            {formError && <p role="alert" className="mt-3 text-sm text-rose-300">{formError}</p>}
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" disabled={deleting} onClick={() => setDeleteOpen(false)} className="rounded-lg border border-zinc-700 px-3 py-2 text-xs text-zinc-300">Cancel</button>
              <button type="button" disabled={deleting} onClick={() => void deleteWorkspace()} className="rounded-lg border border-rose-400/20 bg-rose-400/10 px-3 py-2 text-xs font-semibold text-rose-300 disabled:opacity-50">{deleting ? "Deleting..." : "Delete workspace"}</button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
