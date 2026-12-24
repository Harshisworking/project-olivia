"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { DnsNameSchema } from "@olivia/shared";

type NodeOption = { id: string; name: string; status: string };
type WorkspaceOption = {
  id: string;
  name: string;
  node: { id: string; name: string; status: string };
};

const inputClass =
  "mt-1.5 w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2.5 text-sm text-zinc-100 outline-none placeholder:text-zinc-600 focus:border-emerald-400";

export default function NewProjectPageClient() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialWorkspaceId = searchParams.get("workspaceId") ?? "";
  const [nodes, setNodes] = useState<NodeOption[]>([]);
  const [workspaces, setWorkspaces] = useState<WorkspaceOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState("");
  const [name, setName] = useState("");
  const [repoUrl, setRepoUrl] = useState("");
  const [branch, setBranch] = useState("main");
  const [subpath, setSubpath] = useState("");
  const [subdomain, setSubdomain] = useState("");
  const [containerPort, setContainerPort] = useState("3000");
  const [nodeId, setNodeId] = useState("");
  const [workspaceId, setWorkspaceId] = useState(initialWorkspaceId);
  const [dnsName, setDnsName] = useState("");

  const loadOptions = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [nodeResponse, workspaceResponse] = await Promise.all([
        fetch("/api/nodes", { cache: "no-store" }),
        fetch("/api/workspaces", { cache: "no-store" }),
      ]);
      if (!nodeResponse.ok || !workspaceResponse.ok) {
        throw new Error("Could not load nodes or workspaces.");
      }
      const nodeData = await nodeResponse.json() as NodeOption[];
      const workspaceData = await workspaceResponse.json() as { result?: WorkspaceOption[] };
      setNodes(nodeData);

      const baseWorkspaces = workspaceData.result ?? [];
      const detailedWorkspaces = await Promise.all(baseWorkspaces.map(async (workspace) => {
        const detailResponse = await fetch(`/api/workspaces/${encodeURIComponent(workspace.id)}`, { cache: "no-store" });
        if (!detailResponse.ok) return workspace;
        const detail = await detailResponse.json() as { workspace?: WorkspaceOption };
        return detail.workspace ?? workspace;
      }));
      setWorkspaces(detailedWorkspaces);

      const selectedWorkspace = detailedWorkspaces.find((workspace) => workspace.id === initialWorkspaceId);
      if (selectedWorkspace) {
        setWorkspaceId(selectedWorkspace.id);
        setNodeId(selectedWorkspace.node.id);
      } else {
        setNodeId((current) => current || nodeData.find((node) => node.status !== "OFFLINE")?.id || "");
      }
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load project options.");
    } finally {
      setLoading(false);
    }
  }, [initialWorkspaceId]);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadOptions(), 0);
    return () => window.clearTimeout(timer);
  }, [loadOptions]);

  function selectWorkspace(nextWorkspaceId: string) {
    setWorkspaceId(nextWorkspaceId);
    if (!nextWorkspaceId) return;
    const workspace = workspaces.find((item) => item.id === nextWorkspaceId);
    if (workspace) setNodeId(workspace.node.id);
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submitProject();
  }

  async function submitProject() {
    setSubmitting(true);
    setFormError("");
    if (workspaceId) {
      const parsedDns = DnsNameSchema.safeParse(dnsName.trim());
      if (!dnsName.trim() || !parsedDns.success) {
        setFormError("Internal DNS name must contain only lowercase letters, numbers, and hyphens.");
        setSubmitting(false);
        return;
      }
    }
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
          envVars: {},
          databaseLinks: [],
          ...(workspaceId ? { workspaceId } : {}),
          ...(workspaceId && dnsName.trim() ? { dnsName: dnsName.trim().toLowerCase() } : {}),
        }),
      });
      const result = await response.json().catch(() => null) as { project?: { id: string }; error?: string } | null;
      if (!response.ok || !result?.project?.id) throw new Error(result?.error ?? "Could not create project.");
      router.push(`/dashboard/projects/${encodeURIComponent(result.project.id)}`);
    } catch (createError) {
      setFormError(createError instanceof Error ? createError.message : "Could not create project.");
      setSubmitting(false);
    }
  }

  return (
    <div>
      <Link href="/dashboard" className="text-xs text-zinc-500 hover:text-zinc-300">← All projects</Link>
      <div className="mt-4 mb-7">
        <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-emerald-300">New deployment</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight">Create a project</h1>
      </div>

      {error && <p role="alert" className="mb-5 rounded-lg border border-rose-400/20 bg-rose-400/5 px-3 py-2 text-sm text-rose-200">{error}</p>}
      {loading ? (
        <div className="h-96 animate-pulse rounded-2xl border border-zinc-800 bg-zinc-900/50" />
      ) : (
        <form onSubmit={handleSubmit} className="max-w-3xl space-y-5 rounded-2xl border border-zinc-800 bg-zinc-900/45 p-5 sm:p-7">
          {formError && <p role="alert" className="rounded-lg border border-rose-400/20 bg-rose-400/5 px-3 py-2 text-sm text-rose-200">{formError}</p>}
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-xs font-medium text-zinc-300">Project name
              <input required value={name} onChange={(event) => setName(event.target.value)} className={inputClass} placeholder="Storefront" />
            </label>
            <label className="block text-xs font-medium text-zinc-300">Workspace <span className="text-zinc-600">(optional)</span>
              <select value={workspaceId} onChange={(event) => selectWorkspace(event.target.value)} className={inputClass}>
                <option value="">No workspace</option>
                {workspaces.map((workspace) => <option key={workspace.id} value={workspace.id}>{workspace.name}</option>)}
              </select>
            </label>
          </div>
          {workspaceId && (
            <label className="block max-w-md text-xs font-medium text-zinc-300">Internal DNS name
              <input
                required
                value={dnsName}
                onChange={(event) => setDnsName(event.target.value.trim().toLowerCase().replace(/[^a-z0-9-]/g, ""))}
                className={`${inputClass} font-mono`}
                placeholder="api"
                pattern="[a-z0-9]([a-z0-9-]*[a-z0-9])?"
              />
              <span className="mt-1 block text-[11px] text-zinc-600">Lowercase letters, numbers, and hyphens.</span>
            </label>
          )}
          <label className="block text-xs font-medium text-zinc-300">Git repository URL
            <input required type="url" value={repoUrl} onChange={(event) => setRepoUrl(event.target.value)} className={inputClass} placeholder="https://github.com/acme/storefront" />
          </label>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-xs font-medium text-zinc-300">Branch
              <input required value={branch} onChange={(event) => setBranch(event.target.value)} className={inputClass} />
            </label>
            <label className="block text-xs font-medium text-zinc-300">Subpath <span className="text-zinc-600">(optional)</span>
              <input value={subpath} onChange={(event) => setSubpath(event.target.value)} className={inputClass} placeholder="apps/web" />
            </label>
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <label className="block text-xs font-medium text-zinc-300 sm:col-span-1">Subdomain
              <input required value={subdomain} onChange={(event) => setSubdomain(event.target.value)} className={inputClass} placeholder="storefront" />
            </label>
            <label className="block text-xs font-medium text-zinc-300">Container port
              <input required type="number" min="1" max="65535" value={containerPort} onChange={(event) => setContainerPort(event.target.value)} className={inputClass} />
            </label>
            <label className="block text-xs font-medium text-zinc-300">Server node
              <select required value={nodeId} onChange={(event) => setNodeId(event.target.value)} disabled={Boolean(workspaceId)} className={inputClass}>
                <option value="">Select a node</option>
                {nodes.filter((node) => node.status !== "OFFLINE").map((node) => <option key={node.id} value={node.id}>{node.name} · {node.status}</option>)}
              </select>
            </label>
          </div>
          <div className="flex justify-end gap-2 border-t border-zinc-800 pt-4">
            <Link href="/dashboard" className="rounded-lg border border-zinc-700 px-4 py-2.5 text-sm text-zinc-300 hover:bg-zinc-800">Cancel</Link>
            <button type="submit" disabled={submitting || !nodeId || (Boolean(workspaceId) && !dnsName)} className="rounded-lg bg-emerald-400 px-4 py-2.5 text-sm font-semibold text-zinc-950 disabled:opacity-50">
              {submitting ? "Creating…" : "Create & Deploy"}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
