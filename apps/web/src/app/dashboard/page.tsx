"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { formatDateTime } from "@/lib/date-format";
import GitHubRepositoryPicker from "@/components/projects/GitHubRepositoryPicker";

type DeploymentSummary = {
  id: string;
  status: string;
  startedAt: string;
};

type Project = {
  id: string;
  name: string;
  subdomain: string;
  repoUrl: string;
  branch: string;
  autoDeploy: boolean;
  hostPort: number;
  node: { id: string; name: string; status: string };
  latestDeployment: DeploymentSummary | null;
};

type NodeOption = { id: string; name: string; status: string };
type EnvRow = { id: number; key: string; value: string };
type DatabaseOption = { id: string; name: string; engine: string; status: string; nodeId: string };
type DatabaseLinkRow = { id: number; databaseId: string; envKey: string };

const statusClass: Record<string, string> = {
  QUEUED: "border-amber-300/20 bg-amber-300/10 text-amber-200",
  BUILDING: "border-cyan-300/20 bg-cyan-300/10 text-cyan-200",
  DEPLOYING: "border-violet-300/20 bg-violet-300/10 text-violet-200",
  LIVE: "border-emerald-300/20 bg-emerald-300/10 text-emerald-200",
  FAILED: "border-rose-300/20 bg-rose-300/10 text-rose-200",
};

function DeploymentBadge({ status }: { status?: string }) {
  const label = status ?? "NOT DEPLOYED";
  return (
    <span className={`inline-flex rounded-full border px-2.5 py-1 font-mono text-[10px] font-semibold tracking-wide ${statusClass[label] ?? "border-zinc-700 bg-zinc-800 text-zinc-400"}`}>
      {label}
    </span>
  );
}

function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block text-xs font-medium text-zinc-300">
      {label}
      {children}
    </label>
  );
}

const inputClass = "mt-1.5 w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2.5 text-sm text-zinc-100 outline-none placeholder:text-zinc-600 focus:border-emerald-400";

export default function ProjectsDashboardPage() {
  const router = useRouter();
  const [projects, setProjects] = useState<Project[]>([]);
  const [nodes, setNodes] = useState<NodeOption[]>([]);
  const [databases, setDatabases] = useState<DatabaseOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState("");
  const [modalOpen, setModalOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState("");
  const [name, setName] = useState("");
  const [repoUrl, setRepoUrl] = useState("");
  const [branch, setBranch] = useState("main");
  const [subpath, setSubpath] = useState("");
  const [subdomain, setSubdomain] = useState("");
  const [containerPort, setContainerPort] = useState("3000");
  const [nodeId, setNodeId] = useState("");
  const [envRows, setEnvRows] = useState<EnvRow[]>([]);
  const [rowCounter, setRowCounter] = useState(0);
  const [databaseLinks, setDatabaseLinks] = useState<DatabaseLinkRow[]>([]);
  const [databaseLinkCounter, setDatabaseLinkCounter] = useState(0);

  const loadData = useCallback(async () => {
    setPageError("");
    try {
      const [projectsResponse, nodesResponse, databasesResponse] = await Promise.all([
        fetch("/api/projects", { cache: "no-store" }),
        fetch("/api/nodes", { cache: "no-store" }),
        fetch("/api/databases?project-link-options", { cache: "no-store" }),
      ]);
      if (!projectsResponse.ok || !nodesResponse.ok || !databasesResponse.ok) {
        throw new Error("Could not load projects, server nodes, or managed databases.");
      }
      const [projectData, nodeData, databaseData] = await Promise.all([
        projectsResponse.json() as Promise<Project[]>,
        nodesResponse.json() as Promise<NodeOption[]>,
        databasesResponse.json() as Promise<{ databases: DatabaseOption[] }>,
      ]);
      setProjects(projectData);
      setNodes(nodeData);
      setDatabases(databaseData.databases);
      setNodeId((current) => current || nodeData.find((node) => node.status !== "OFFLINE")?.id || "");
    } catch (error) {
      setPageError(error instanceof Error ? error.message : "Could not load dashboard data.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadData(), 0);
    return () => window.clearTimeout(timer);
  }, [loadData]);

  function addEnvRow() {
    setEnvRows((rows) => [...rows, { id: rowCounter, key: "", value: "" }]);
    setRowCounter((value) => value + 1);
  }

  function updateEnvRow(id: number, field: "key" | "value", value: string) {
    setEnvRows((rows) => rows.map((row) => row.id === id ? { ...row, [field]: value } : row));
  }

  function addDatabaseLink() {
    setDatabaseLinks((links) => [...links, {
      id: databaseLinkCounter,
      databaseId: "",
      envKey: "DATABASE_URL",
    }]);
    setDatabaseLinkCounter((value) => value + 1);
  }

  function updateDatabaseLink(id: number, field: "databaseId" | "envKey", value: string) {
    setDatabaseLinks((links) => links.map((link) => link.id === id
      ? { ...link, [field]: field === "envKey" ? value.toUpperCase() : value }
      : link));
  }

  const databaseLinkKeys = databaseLinks.map((link) => link.envKey.trim());
  const hasInvalidDatabaseLinks = databaseLinks.some((link, index) =>
    !link.databaseId ||
    !databases.some((database) => database.id === link.databaseId && database.nodeId === nodeId) ||
    !/^[A-Z_][A-Z0-9_]*$/.test(link.envKey) ||
    databaseLinkKeys.indexOf(link.envKey.trim()) !== index ||
    databaseLinks.some((other, otherIndex) => otherIndex !== index && other.databaseId === link.databaseId)
  );

  async function createProject(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setFormError("");
    const envVars = Object.fromEntries(
      envRows.filter((row) => row.key.trim()).map((row) => [row.key.trim(), row.value]),
    );

    try {
      const response = await fetch("/api/projects", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name,
          repoUrl,
          branch,
          ...(subpath.trim() ? { subpath: subpath.trim() } : {}),
          subdomain,
          containerPort: Number(containerPort),
          nodeId,
          envVars,
          databaseLinks: databaseLinks.map(({ databaseId, envKey }) => ({ databaseId, envKey })),
        }),
      });
      const result = await response.json() as { project?: { id: string }; error?: string };
      if (!response.ok || !result.project?.id) {
        throw new Error(result.error ?? "Could not create project.");
      }
      router.push(`/dashboard/projects/${encodeURIComponent(result.project.id)}`);
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "Could not create project.");
      setSubmitting(false);
    }
  }

  return (
    <div>
      <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-emerald-300">Workspace</p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight">Projects</h1>
          <p className="mt-2 text-sm text-zinc-500">Deployments running on infrastructure you control.</p>
        </div>
        <button
          type="button"
          onClick={() => { setModalOpen(true); setFormError(""); }}
          className="rounded-lg bg-emerald-400 px-4 py-2.5 text-sm font-semibold text-zinc-950 transition hover:bg-emerald-300"
        >
          <span className="mr-2 text-base">+</span> New Project
        </button>
      </div>

      {pageError && (
        <div role="alert" className="mb-5 rounded-xl border border-rose-400/20 bg-rose-400/5 px-4 py-3 text-sm text-rose-200">
          {pageError}
          <button type="button" onClick={() => void loadData()} className="ml-3 underline underline-offset-2">Retry</button>
        </div>
      )}

      {loading ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2].map((item) => <div key={item} className="h-52 animate-pulse rounded-2xl border border-zinc-800 bg-zinc-900/50" />)}
        </div>
      ) : projects.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-zinc-700 bg-zinc-900/30 px-6 py-16 text-center">
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-zinc-700 bg-zinc-900 font-mono text-xl text-emerald-300">↗</span>
          <h2 className="mt-5 text-lg font-semibold">Your next deployment starts here</h2>
          <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-zinc-500">Connect a Git repository, choose a server node, and Olivia will take it from build to live.</p>
          <button type="button" onClick={() => setModalOpen(true)} className="mt-6 rounded-lg border border-emerald-400/30 bg-emerald-400/10 px-4 py-2.5 text-sm font-medium text-emerald-200 hover:bg-emerald-400/15">
            Create your first project
          </button>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {projects.map((project) => (
            <Link
              key={project.id}
              href={`/dashboard/projects/${encodeURIComponent(project.id)}`}
              className="group rounded-2xl border border-zinc-800 bg-zinc-900/50 p-5 transition hover:border-zinc-700 hover:bg-zinc-900"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="truncate text-base font-semibold text-zinc-100 group-hover:text-white">{project.name}</h2>
                  <p className="mt-1 truncate font-mono text-xs text-cyan-300">{project.subdomain}.dragoleo.site</p>
                </div>
                <div className="flex flex-col items-end gap-2">
                  <DeploymentBadge status={project.latestDeployment?.status} />
                  {project.autoDeploy && (
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-300/20 bg-emerald-300/10 px-2 py-1 font-mono text-[9px] font-semibold tracking-wide text-emerald-200">
                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                      Auto-deploy
                    </span>
                  )}
                </div>
              </div>
              <div className="mt-5 space-y-3 border-t border-zinc-800 pt-4 text-xs">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-zinc-500">Repository</span>
                  <span className="max-w-[65%] truncate text-right text-zinc-300" title={project.repoUrl}>{project.repoUrl.replace(/^https?:\/\/(www\.)?/, "")}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-zinc-500">Branch</span>
                  <span className="font-mono text-zinc-300">{project.branch}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-zinc-500">Server node</span>
                  <span className="text-zinc-300">{project.node.name}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-zinc-500">Host port</span>
                  <span className="font-mono text-zinc-300">{project.hostPort}</span>
                </div>
              </div>
              {project.latestDeployment && (
                <p className="mt-4 text-[11px] text-zinc-600">
                  Last deployment {formatDateTime(project.latestDeployment.startedAt)}
                </p>
              )}
            </Link>
          ))}
        </div>
      )}

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/70 p-4 backdrop-blur-sm">
          <section role="dialog" aria-modal="true" aria-labelledby="new-project-title" className="flex flex-col max-h-[90vh] w-full max-w-2xl overflow-hidden rounded-2xl border border-zinc-700 bg-zinc-900 shadow-2xl">
            <div className="flex shrink-0 items-start justify-between border-b border-zinc-800 px-5 py-4 sm:px-7">
              <div>
                <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-emerald-300">New deployment</p>
                <h2 id="new-project-title" className="mt-1 text-lg font-semibold">Create a project</h2>
              </div>
              <button type="button" onClick={() => setModalOpen(false)} aria-label="Close dialog" className="rounded-md px-2 py-1 text-zinc-500 hover:bg-zinc-800 hover:text-white">✕</button>
            </div>
            <form onSubmit={createProject} className="flex min-h-0 flex-1 flex-col overflow-hidden">
              <div className="flex-1 min-h-0 overflow-y-auto p-5 sm:p-7">
                <div className="space-y-5">
                  {formError && <p role="alert" className="rounded-lg border border-rose-400/20 bg-rose-400/5 px-3 py-2 text-sm text-rose-200">{formError}</p>}
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="Project name">
                      <input required value={name} onChange={(event) => setName(event.target.value)} className={inputClass} placeholder="Storefront" />
                    </Field>
                    <Field label="Server node">
                      <select
                        required
                        value={nodeId}
                        onChange={(event) => {
                          setNodeId(event.target.value);
                          setDatabaseLinks((links) => links.map((link) => ({ ...link, databaseId: "" })));
                        }}
                        className={inputClass}
                      >
                        <option value="">Select a node</option>
                        {nodes.filter((node) => node.status !== "OFFLINE").map((node) => <option key={node.id} value={node.id}>{node.name} · {node.status}</option>)}
                      </select>
                    </Field>
                  </div>
                  <GitHubRepositoryPicker
                    name={name}
                    repoUrl={repoUrl}
                    branch={branch}
                    onNameChange={setName}
                    onRepoUrlChange={setRepoUrl}
                    onBranchChange={setBranch}
                  />
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="Subpath (optional)">
                      <input value={subpath} onChange={(event) => setSubpath(event.target.value)} className={inputClass} placeholder="apps/web" />
                    </Field>
                  </div>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="Subdomain">
                      <div className="mt-1.5 flex overflow-hidden rounded-lg border border-zinc-700 bg-zinc-950 focus-within:border-emerald-400">
                        <input required value={subdomain} onChange={(event) => setSubdomain(event.target.value)} className="min-w-0 flex-1 bg-transparent px-3 py-2.5 text-sm text-zinc-100 outline-none placeholder:text-zinc-600" placeholder="storefront" />
                        <span className="flex items-center border-l border-zinc-800 px-2.5 text-[11px] text-zinc-500">.dragoleo.site</span>
                      </div>
                    </Field>
                    <Field label="Container port">
                      <input required type="number" min="1" max="65535" value={containerPort} onChange={(event) => setContainerPort(event.target.value)} className={inputClass} />
                    </Field>
                  </div>
                  <div>
                    <div className="mb-2 flex items-center justify-between">
                      <span className="text-xs font-medium text-zinc-300">Environment variables</span>
                      <span className="text-[11px] text-zinc-600">Values are encrypted at rest</span>
                    </div>
                    <div className="space-y-2">
                      {envRows.map((row) => (
                        <div key={row.id} className="flex gap-2">
                          <input aria-label="Variable key" value={row.key} onChange={(event) => updateEnvRow(row.id, "key", event.target.value)} className={`${inputClass} mt-0`} placeholder="KEY" />
                          <input aria-label="Variable value" type="password" value={row.value} onChange={(event) => updateEnvRow(row.id, "value", event.target.value)} className={`${inputClass} mt-0`} placeholder="Value" />
                          <button type="button" onClick={() => setEnvRows((rows) => rows.filter((entry) => entry.id !== row.id))} aria-label="Remove variable" className="rounded-lg px-3 text-zinc-500 hover:bg-zinc-800 hover:text-rose-300">×</button>
                        </div>
                      ))}
                    </div>
                    <button type="button" onClick={addEnvRow} className="mt-2 text-xs font-medium text-emerald-300 hover:text-emerald-200">+ Add Variable</button>
                  </div>
                  <div>
                    <div className="mb-2">
                      <span className="text-xs font-medium text-zinc-300">Linked Databases</span>
                      <p className="mt-1 text-[11px] text-zinc-600">Managed PostgreSQL databases on the selected node.</p>
                    </div>
                    <div className="space-y-2">
                      {databaseLinks.map((link) => (
                        <div key={link.id} className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)_auto]">
                          <select
                            aria-label="Linked database"
                            required
                            value={link.databaseId}
                            onChange={(event) => updateDatabaseLink(link.id, "databaseId", event.target.value)}
                            className={`${inputClass} mt-0`}
                          >
                            <option value="">Select a PostgreSQL database</option>
                            {databases.filter((database) => database.nodeId === nodeId).map((database) => (
                              <option
                                key={database.id}
                                value={database.id}
                                disabled={databaseLinks.some((other) => other.id !== link.id && other.databaseId === database.id)}
                              >
                                {database.name} · {database.status}
                              </option>
                            ))}
                          </select>
                          <input
                            aria-label="Environment variable name"
                            required
                            value={link.envKey}
                            onChange={(event) => updateDatabaseLink(link.id, "envKey", event.target.value)}
                            className={`${inputClass} mt-0 font-mono`}
                            placeholder="DATABASE_URL"
                          />
                          <button
                            type="button"
                            onClick={() => setDatabaseLinks((links) => links.filter((item) => item.id !== link.id))}
                            aria-label="Remove linked database"
                            className="rounded-lg px-3 text-zinc-500 hover:bg-zinc-800 hover:text-rose-300"
                          >
                            Remove
                          </button>
                        </div>
                      ))}
                    </div>
                    {databaseLinks.some((link) => !/^[A-Z_][A-Z0-9_]*$/.test(link.envKey)) && (
                      <p className="mt-2 text-xs text-rose-300">Names must match /^[A-Z_][A-Z0-9_]*$/ and use uppercase letters.</p>
                    )}
                    {new Set(databaseLinkKeys).size !== databaseLinkKeys.length && (
                      <p className="mt-2 text-xs text-rose-300">Each linked database needs a unique environment variable name.</p>
                    )}
                    <button type="button" onClick={addDatabaseLink} className="mt-2 text-xs font-medium text-emerald-300 hover:text-emerald-200">+ Link Database</button>
                  </div>
                  {nodes.length === 0 && <p className="text-xs text-amber-200">Add a server node before creating a project.</p>}
                  {databaseLinks.length > 0 && databases.filter((database) => database.nodeId === nodeId).length === 0 && (
                    <p className="text-xs text-amber-200">No managed PostgreSQL databases are available on this node.</p>
                  )}
                </div>
              </div>
              <div className="flex shrink-0 justify-end gap-2 border-t border-zinc-800 px-5 pb-5 pt-4 sm:px-7 sm:pb-7">
                <button type="button" onClick={() => setModalOpen(false)} className="rounded-lg border border-zinc-700 px-4 py-2.5 text-sm text-zinc-300 hover:bg-zinc-800">Cancel</button>
                <button type="submit" disabled={submitting || !nodeId || hasInvalidDatabaseLinks} className="rounded-lg bg-emerald-400 px-4 py-2.5 text-sm font-semibold text-zinc-950 hover:bg-emerald-300 disabled:cursor-not-allowed disabled:opacity-50">
                  {submitting ? "Creating…" : "Create & Deploy"}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
    </div>
  );
}
