"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import CreateWorkspaceWizard from "@/components/workspaces/CreateWorkspaceWizard";

type Workspace = {
  id: string;
  name: string;
  description: string | null;
  slug: string;
  networkName: string;
  node: { id: string; name: string; status: string } | null;
  _count?: { projects: number; databases: number };
};

type NodeOption = { id: string; name: string; status: string };

export default function WorkspacesPageClient() {
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [nodes, setNodes] = useState<NodeOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [modalOpen, setModalOpen] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [workspaceResponse, nodeResponse] = await Promise.all([
        fetch("/api/workspaces", { cache: "no-store" }),
        fetch("/api/nodes", { cache: "no-store" }),
      ]);
      if (!workspaceResponse.ok || !nodeResponse.ok) {
        throw new Error("Could not load workspaces or server nodes.");
      }
      const workspaceData = await workspaceResponse.json() as { result?: Workspace[]; workspaces?: Workspace[] };
      const nodeData = await nodeResponse.json() as NodeOption[];
      const baseWorkspaces = workspaceData.result ?? workspaceData.workspaces ?? [];
      const enrichedWorkspaces = await Promise.all(baseWorkspaces.map(async (workspace) => {
        try {
          const detailResponse = await fetch(`/api/workspaces/${encodeURIComponent(workspace.id)}`, { cache: "no-store" });
          if (!detailResponse.ok) return workspace;
          const detail = await detailResponse.json() as { workspace?: Workspace };
          return detail.workspace ? { ...workspace, node: detail.workspace.node } : workspace;
        } catch {
          return workspace;
        }
      }));
      setWorkspaces(enrichedWorkspaces);
      setNodes(nodeData);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load workspaces.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadData(), 0);
    return () => window.clearTimeout(timer);
  }, [loadData]);

  return (
    <div>
      <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-emerald-300">Infrastructure</p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight">Workspaces</h1>
          <p className="mt-2 text-sm text-zinc-500">Isolated service networks across your projects.</p>
        </div>
        <button type="button" disabled={loading} onClick={() => setModalOpen(true)} className="rounded-lg bg-emerald-400 px-4 py-2.5 text-sm font-semibold text-zinc-950 transition hover:bg-emerald-300 disabled:cursor-not-allowed disabled:opacity-50">
          <span className="mr-2 text-base">+</span> Create Workspace
        </button>
      </div>

      {error && (
        <div role="alert" className="mb-5 rounded-xl border border-rose-400/20 bg-rose-400/5 px-4 py-3 text-sm text-rose-200">
          {error}
          <button type="button" onClick={() => void loadData()} className="ml-3 underline underline-offset-2">Retry</button>
        </div>
      )}

      {loading ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2].map((item) => <div key={item} className="h-52 animate-pulse rounded-2xl border border-zinc-800 bg-zinc-900/50" />)}
        </div>
      ) : workspaces.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-zinc-700 bg-zinc-900/30 px-6 py-16 text-center">
          <h2 className="text-lg font-semibold">No workspaces yet</h2>
          <p className="mt-2 text-sm text-zinc-500">Create a workspace to group projects and enable internal DNS links.</p>
          <button type="button" disabled={loading} onClick={() => setModalOpen(true)} className="mt-6 rounded-lg border border-emerald-400/30 bg-emerald-400/10 px-4 py-2.5 text-sm text-emerald-200 disabled:opacity-50">
            Create your first workspace
          </button>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {workspaces.map((workspace) => (
            <Link key={workspace.id} href={`/workspaces/${encodeURIComponent(workspace.id)}`} className="group rounded-2xl border border-zinc-800 bg-zinc-900/50 p-5 transition hover:border-zinc-700 hover:bg-zinc-900">
              <h2 className="text-base font-semibold text-zinc-100 group-hover:text-white">{workspace.name}</h2>
              <p className="mt-2 min-h-10 text-sm leading-5 text-zinc-500">{workspace.description || "No description"}</p>
              <span className="mt-3 inline-flex rounded-full border border-zinc-700 bg-zinc-950 px-2.5 py-1 font-mono text-[10px] text-cyan-300">
                {workspace.networkName}
              </span>
              <dl className="mt-5 space-y-3 border-t border-zinc-800 pt-4 text-xs">
                <div className="flex justify-between gap-3"><dt className="text-zinc-500">Node</dt><dd className="text-zinc-300">{workspace.node?.name ?? "Unknown"} · {workspace.node?.status ?? "UNKNOWN"}</dd></div>
                <div className="flex justify-between gap-3"><dt className="text-zinc-500">Projects</dt><dd className="font-mono text-zinc-300">{workspace._count?.projects ?? 0}</dd></div>
                <div className="flex justify-between gap-3"><dt className="text-zinc-500">Databases</dt><dd className="font-mono text-zinc-300">{workspace._count?.databases ?? 0}</dd></div>
              </dl>
              <p className="mt-4 font-mono text-[11px] text-zinc-600">{workspace.slug}</p>
            </Link>
          ))}
        </div>
      )}

      {modalOpen && (
        <CreateWorkspaceWizard
          nodes={nodes}
          onClose={() => setModalOpen(false)}
          onComplete={() => {
            setModalOpen(false);
            void loadData();
          }}
        />
      )}
    </div>
  );
}
