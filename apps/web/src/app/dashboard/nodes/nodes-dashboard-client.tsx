"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";

type NodeHealth = {
  hostname?: string;
  dockerRunning?: boolean;
  nginxRunning?: boolean;
  totalRamMb?: number;
  freeRamMb?: number;
  cpuPercent?: number;
  cpuCount?: number;
  activeContainers?: number;
  freeDiskGb?: number;
};

type Node = {
  id: string;
  name: string;
  tailscaleIp: string;
  agentPort: number;
  status: "ONLINE" | "OFFLINE" | "DEGRADED" | string;
  lastSeenAt: string | null;
  health: NodeHealth | null;
};

const fieldClass = "mt-1.5 w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2.5 text-sm text-zinc-100 outline-none placeholder:text-zinc-600 focus:border-emerald-400";

function formatMemory(mb?: number): string {
  if (mb === undefined || !Number.isFinite(mb)) return "—";
  return mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.round(mb)} MB`;
}

export default function NodesDashboardClient({ isAdmin }: { isAdmin: boolean }) {
  const [nodes, setNodes] = useState<Node[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [addOpen, setAddOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [formError, setFormError] = useState("");
  const [name, setName] = useState("");
  const [tailscaleIp, setTailscaleIp] = useState("");
  const [agentPort, setAgentPort] = useState("9876");
  const [agentSecret, setAgentSecret] = useState("");

  const loadNodes = useCallback(async () => {
    try {
      const response = await fetch("/api/nodes", { cache: "no-store" });
      if (!response.ok) throw new Error("Could not load server telemetry.");
      setNodes(await response.json() as Node[]);
      setError("");
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load server telemetry.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const initialLoad = window.setTimeout(() => void loadNodes(), 0);
    const timer = window.setInterval(() => void loadNodes(), 10_000);
    return () => {
      window.clearTimeout(initialLoad);
      window.clearInterval(timer);
    };
  }, [loadNodes]);

  async function addNode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAdding(true);
    setFormError("");
    try {
      const response = await fetch("/api/nodes", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name, tailscaleIp, agentPort: Number(agentPort), agentSecret }),
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error ?? "Could not add server node.");
      setAgentSecret("");
      setAddOpen(false);
      setName("");
      setTailscaleIp("");
      await loadNodes();
    } catch (addError) {
      setFormError(addError instanceof Error ? addError.message : "Could not add server node.");
    } finally {
      setAdding(false);
    }
  }

  return (
    <div>
      <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-cyan-300">Infrastructure</p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight">Server nodes</h1>
          <p className="mt-2 text-sm text-zinc-500">Live health and resource telemetry from your connected hosts.</p>
        </div>
        {isAdmin ? (
          <button type="button" onClick={() => { setAddOpen(true); setFormError(""); }} className="rounded-lg bg-emerald-400 px-4 py-2.5 text-sm font-semibold text-zinc-950 transition hover:bg-emerald-300">
            + Add Server Node
          </button>
        ) : (
          <span className="rounded-full border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs text-zinc-400">Managed Infrastructure</span>
        )}
      </div>

      <div className="mb-4 flex items-center justify-between text-xs text-zinc-500">
        <span>{nodes.length} {nodes.length === 1 ? "node" : "nodes"} · refreshed every 10 seconds</span>
        <button type="button" onClick={() => void loadNodes()} className="hover:text-zinc-200">Refresh now</button>
      </div>
      {error && <p role="alert" className="mb-4 rounded-lg border border-rose-400/20 bg-rose-400/5 px-4 py-3 text-sm text-rose-200">{error}</p>}

      {loading ? (
        <div className="grid gap-4 lg:grid-cols-2">{[0, 1].map((item) => <div key={item} className="h-64 animate-pulse rounded-2xl border border-zinc-800 bg-zinc-900/50" />)}</div>
      ) : nodes.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-zinc-700 px-6 py-16 text-center">
          <div className="font-mono text-3xl text-zinc-600">⌁</div>
          <h2 className="mt-4 text-base font-semibold">No server nodes connected</h2>
          <p className="mt-2 text-sm text-zinc-500">{isAdmin ? "Add a node to start deploying projects." : "Your administrator will connect infrastructure for your projects."}</p>
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {nodes.map((node) => {
            const health = node.health;
            const totalRam = health?.totalRamMb ?? 0;
            const freeRam = health?.freeRamMb ?? 0;
            const usedPercent = totalRam > 0 ? Math.min(100, Math.max(0, ((totalRam - freeRam) / totalRam) * 100)) : 0;
            const cpu = health?.cpuPercent;
            return (
              <article key={node.id} className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-5 sm:p-6">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="flex items-start gap-3">
                    <span className={`mt-1.5 h-2.5 w-2.5 rounded-full ${node.status === "ONLINE" ? "bg-emerald-400 shadow-[0_0_12px_rgba(52,211,153,0.5)]" : node.status === "DEGRADED" ? "bg-amber-300" : "bg-zinc-600"}`} />
                    <div>
                      <h2 className="font-semibold">{node.name}</h2>
                      <p className="mt-1 font-mono text-xs text-zinc-500">{health?.hostname ?? node.tailscaleIp}{node.agentPort !== 9876 ? `:${node.agentPort}` : ""}</p>
                    </div>
                  </div>
                  <span className={`rounded-full border px-2.5 py-1 font-mono text-[10px] font-semibold ${node.status === "ONLINE" ? "border-emerald-400/20 bg-emerald-400/10 text-emerald-300" : node.status === "DEGRADED" ? "border-amber-300/20 bg-amber-300/10 text-amber-200" : "border-zinc-700 bg-zinc-800 text-zinc-400"}`}>
                    {node.status}
                  </span>
                </div>

                <div className="mt-6 grid grid-cols-2 gap-3">
                  <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-3.5">
                    <p className="text-[10px] uppercase tracking-wider text-zinc-600">CPU load</p>
                    <p className="mt-2 font-mono text-xl text-zinc-100">{cpu === undefined ? "—" : `${cpu.toFixed(1)}%`}</p>
                    {health?.cpuCount !== undefined && <p className="mt-1 text-[10px] text-zinc-600">{health.cpuCount} cores</p>}
                  </div>
                  <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-3.5">
                    <p className="text-[10px] uppercase tracking-wider text-zinc-600">Containers</p>
                    <p className="mt-2 font-mono text-xl text-zinc-100">{health?.activeContainers ?? "—"}</p>
                    <p className="mt-1 text-[10px] text-zinc-600">active workloads</p>
                  </div>
                </div>

                <div className="mt-4 rounded-xl border border-zinc-800 bg-zinc-950/60 p-3.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-zinc-500">Memory</span>
                    <span className="font-mono text-zinc-300">{formatMemory(totalRam - freeRam)} / {formatMemory(totalRam)}</span>
                  </div>
                  <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-zinc-800">
                    <div className={`h-full rounded-full transition-all ${usedPercent > 85 ? "bg-amber-400" : "bg-gradient-to-r from-emerald-500 to-cyan-400"}`} style={{ width: `${usedPercent}%` }} />
                  </div>
                </div>

                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-zinc-500">Disk free</span>
                  <span className="font-mono text-zinc-300">{health?.freeDiskGb === undefined ? "Not reported" : `${health.freeDiskGb.toFixed(1)} GB`}</span>
                </div>
                <div className="mt-4 flex items-center justify-between border-t border-zinc-800 pt-3 text-[10px] text-zinc-600">
                  <span>Docker {health?.dockerRunning === undefined ? "—" : health.dockerRunning ? "ready" : "unavailable"} · Nginx {health?.nginxRunning === undefined ? "—" : health.nginxRunning ? "ready" : "unavailable"}</span>
                  <span>Seen {node.lastSeenAt ? new Date(node.lastSeenAt).toLocaleTimeString() : "never"}</span>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {isAdmin && addOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <section role="dialog" aria-modal="true" aria-labelledby="add-node-title" className="w-full max-w-lg rounded-2xl border border-zinc-700 bg-zinc-900 p-6 shadow-2xl">
            <div className="flex items-start justify-between">
              <div><p className="font-mono text-[10px] uppercase tracking-wider text-emerald-300">Infrastructure</p><h2 id="add-node-title" className="mt-1 text-lg font-semibold">Add server node</h2></div>
              <button type="button" onClick={() => { setAddOpen(false); setAgentSecret(""); }} aria-label="Close dialog" className="px-2 text-zinc-500 hover:text-white">✕</button>
            </div>
            <form onSubmit={addNode} className="mt-5 space-y-4">
              {formError && <p role="alert" className="rounded-lg border border-rose-400/20 bg-rose-400/5 p-3 text-xs text-rose-200">{formError}</p>}
              <label className="block text-xs text-zinc-300">Node name<input required value={name} onChange={(event) => setName(event.target.value)} className={fieldClass} placeholder="Hetzner EU" /></label>
              <label className="block text-xs text-zinc-300">Tailscale IP<input required value={tailscaleIp} onChange={(event) => setTailscaleIp(event.target.value)} className={fieldClass} placeholder="100.x.x.x" /></label>
              <div className="grid grid-cols-2 gap-3">
                <label className="block text-xs text-zinc-300">Agent port<input required type="number" min="1" max="65535" value={agentPort} onChange={(event) => setAgentPort(event.target.value)} className={fieldClass} /></label>
                <label className="block text-xs text-zinc-300">Agent secret<input required type="password" autoComplete="new-password" value={agentSecret} onChange={(event) => setAgentSecret(event.target.value)} className={fieldClass} /></label>
              </div>
              <p className="text-[11px] leading-5 text-zinc-500">The secret is encrypted before storage and is never returned to the browser.</p>
              <div className="flex justify-end gap-2 border-t border-zinc-800 pt-4">
                <button type="button" onClick={() => { setAddOpen(false); setAgentSecret(""); }} className="rounded-lg border border-zinc-700 px-4 py-2 text-sm text-zinc-300 hover:bg-zinc-800">Cancel</button>
                <button type="submit" disabled={adding} className="rounded-lg bg-emerald-400 px-4 py-2 text-sm font-semibold text-zinc-950 hover:bg-emerald-300 disabled:opacity-50">{adding ? "Adding…" : "Add node"}</button>
              </div>
            </form>
          </section>
        </div>
      )}
    </div>
  );
}
