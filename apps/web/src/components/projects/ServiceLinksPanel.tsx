"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { CreateServiceLinkSchema, UpdateServiceLinkSchema } from "@olivia/shared";

type TargetProject = {
  id: string;
  name: string;
  slug: string;
  dnsName: string | null;
  containerPort: number;
};

type ServiceLink = {
  id: string;
  envKey: string;
  protocol: "http" | "ws";
  resolvedUrl: string;
  targetProject: TargetProject;
};

type WorkspaceProject = TargetProject;

const inputClass =
  "mt-1.5 w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2.5 text-sm text-zinc-100 outline-none placeholder:text-zinc-600 focus:border-emerald-400";

export function ServiceLinksPanel({
  projectId,
  workspaceId,
}: {
  projectId: string;
  workspaceId: string | null;
}) {
  const [links, setLinks] = useState<ServiceLink[]>([]);
  const [projects, setProjects] = useState<WorkspaceProject[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [targetProjectId, setTargetProjectId] = useState("");
  const [envKey, setEnvKey] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [deletingId, setDeletingId] = useState("");
  const [copiedId, setCopiedId] = useState("");
  const [formError, setFormError] = useState("");
  const [editingLinkId, setEditingLinkId] = useState("");
  const [editEnvKey, setEditEnvKey] = useState("");
  const [editProtocol, setEditProtocol] = useState<"http" | "ws">("http");
  const [savingLinkId, setSavingLinkId] = useState("");
  const [linkEditError, setLinkEditError] = useState("");

  const loadLinks = useCallback(async () => {
    if (!workspaceId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const projectLinksUrl = `/api/projects/${encodeURIComponent(projectId)}/links`;
      let linksResponse = await fetch(projectLinksUrl, { cache: "no-store" });
      if (linksResponse.status === 404) {
        linksResponse = await fetch(`/api/workspaces/${encodeURIComponent(projectId)}/links`, { cache: "no-store" });
      }
      const workspaceResponse = await fetch(`/api/workspaces/${encodeURIComponent(workspaceId)}`, { cache: "no-store" });
      const [linksResult, workspaceResult] = await Promise.all([
        linksResponse.json().catch(() => null) as Promise<{ links?: ServiceLink[]; error?: string } | null>,
        workspaceResponse.json().catch(() => null) as Promise<{ workspace?: { projects?: WorkspaceProject[] }; error?: string } | null>,
      ]);
      if (!linksResponse.ok) throw new Error(linksResult?.error ?? "Could not load service links.");
      setLinks(linksResult?.links ?? []);
      setProjects((workspaceResult?.workspace?.projects ?? []).filter((project) => project.id !== projectId));
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load service links.");
    } finally {
      setLoading(false);
    }
  }, [projectId, workspaceId]);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadLinks(), 0);
    return () => window.clearTimeout(timer);
  }, [loadLinks]);

  async function createLink(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setFormError("");

    const parsed = CreateServiceLinkSchema.safeParse({
      targetProjectId,
      envKey: envKey.trim().toUpperCase(),
      protocol: "http",
    });
    if (!parsed.success) {
      setFormError(parsed.error.issues[0]?.message ?? "Invalid service link.");
      setSubmitting(false);
      return;
    }

    try {
      const projectLinksUrl = `/api/projects/${encodeURIComponent(projectId)}/links`;
      let response = await fetch(projectLinksUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(parsed.data),
      });
      if (response.status === 404) {
        response = await fetch(`/api/workspaces/${encodeURIComponent(projectId)}/links`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(parsed.data),
        });
      }
      const result = await response.json().catch(() => null) as { error?: string } | null;
      if (!response.ok) throw new Error(result?.error ?? "Could not add service link.");
      setTargetProjectId("");
      setEnvKey("");
      await loadLinks();
    } catch (createError) {
      setFormError(createError instanceof Error ? createError.message : "Could not add service link.");
    } finally {
      setSubmitting(false);
    }
  }

  async function deleteLink(linkId: string) {
    setDeletingId(linkId);
    setFormError("");
    try {
      let response = await fetch(
        `/api/projects/${encodeURIComponent(projectId)}/links/${encodeURIComponent(linkId)}`,
        { method: "DELETE" },
      );
      if (response.status === 404) {
        response = await fetch(
          `/api/workspaces/${encodeURIComponent(projectId)}/links/${encodeURIComponent(linkId)}`,
          { method: "DELETE" },
        );
      }
      const result = await response.json().catch(() => null) as { error?: string } | null;
      if (!response.ok) throw new Error(result?.error ?? "Could not remove service link.");
      await loadLinks();
    } catch (deleteError) {
      setFormError(deleteError instanceof Error ? deleteError.message : "Could not remove service link.");
    } finally {
      setDeletingId("");
    }
  }

  function editLink(link: ServiceLink) {
    setEditingLinkId(link.id);
    setEditEnvKey(link.envKey);
    setEditProtocol(link.protocol);
    setLinkEditError("");
  }

  async function saveLink(linkId: string) {
    const parsed = UpdateServiceLinkSchema.safeParse({
      envKey: editEnvKey.trim().toUpperCase(),
      protocol: editProtocol,
    });
    if (!parsed.success) {
      setLinkEditError(parsed.error.issues[0]?.message ?? "Invalid service link.");
      return;
    }

    setSavingLinkId(linkId);
    setLinkEditError("");
    try {
      const projectLinkUrl = `/api/projects/${encodeURIComponent(projectId)}/links/${encodeURIComponent(linkId)}`;
      let response = await fetch(projectLinkUrl, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(parsed.data),
      });
      if (response.status === 404) {
        response = await fetch(`/api/workspaces/${encodeURIComponent(projectId)}/links/${encodeURIComponent(linkId)}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(parsed.data),
        });
      }
      const result = await response.json().catch(() => null) as { link?: ServiceLink; error?: string } | null;
      if (!response.ok || !result?.link) {
        throw new Error(result?.error ?? "Could not update service link.");
      }
      const updatedLink = result.link;
      setLinks((current) => current.map((link) => link.id === linkId ? updatedLink : link));
      setEditingLinkId("");
      setLinkEditError("");
    } catch (saveError) {
      setLinkEditError(saveError instanceof Error ? saveError.message : "Could not update service link.");
    } finally {
      setSavingLinkId("");
    }
  }

  async function copyUrl(link: ServiceLink) {
    try {
      await navigator.clipboard.writeText(link.resolvedUrl);
      setCopiedId(link.id);
      window.setTimeout(() => setCopiedId((current) => current === link.id ? "" : current), 1800);
    } catch {
      setFormError("Could not copy the resolved URL.");
    }
  }

  if (!workspaceId) {
    return (
      <section className="mt-6 rounded-2xl border border-zinc-800 bg-zinc-900/45 p-5">
        <h2 className="text-sm font-semibold">Inter-service DNS links</h2>
        <p className="mt-2 text-xs text-zinc-500">This project must belong to a workspace to use internal DNS linking.</p>
      </section>
    );
  }

  return (
    <section className="mt-6 overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900/45">
      <div className="border-b border-zinc-800 px-5 py-4">
        <h2 className="text-sm font-semibold">Inter-service DNS links</h2>
        <p className="mt-1 text-xs text-zinc-500">Link projects that share this workspace network.</p>
      </div>
      <div className="p-5">
        <div className="mb-4 rounded-lg border border-cyan-300/15 bg-cyan-300/5 px-3 py-2 text-xs text-cyan-200">
          Trigger a redeploy after adding or removing DNS links so they are injected into the running container.
        </div>

        {error && (
          <div role="alert" className="mb-4 rounded-lg border border-rose-400/20 bg-rose-400/5 px-3 py-2 text-sm text-rose-200">
            {error}
            <button type="button" onClick={() => void loadLinks()} className="ml-3 underline underline-offset-2">Retry</button>
          </div>
        )}
        {formError && <p role="alert" className="mb-3 text-xs text-rose-300">{formError}</p>}

        {loading ? (
          <div className="h-24 animate-pulse rounded-xl border border-zinc-800 bg-zinc-950/40" />
        ) : links.length === 0 ? (
          <p className="mb-4 text-xs text-zinc-600">No inter-service links configured.</p>
        ) : (
          <div className="mb-5 divide-y divide-zinc-800/70 overflow-hidden rounded-xl border border-zinc-800">
            {links.map((link) => (
              <div key={link.id} className="grid gap-3 px-4 py-3 text-xs sm:grid-cols-[minmax(100px,0.7fr)_minmax(150px,1fr)_auto_minmax(180px,1fr)_auto] sm:items-center">
                {editingLinkId === link.id ? (
                  <input
                    aria-label={`Environment key for ${link.targetProject.name}`}
                    value={editEnvKey}
                    onChange={(event) => setEditEnvKey(event.target.value.toUpperCase())}
                    className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-1.5 font-mono text-xs text-zinc-100 outline-none focus:border-emerald-400"
                  />
                ) : (
                  <span className="font-mono text-zinc-200">{link.envKey}</span>
                )}
                <div>
                  <p className="text-zinc-300">{link.targetProject.name}</p>
                  <p className="mt-1 font-mono text-[10px] text-cyan-300">{link.targetProject.dnsName ?? link.targetProject.slug}</p>
                </div>
                {editingLinkId === link.id ? (
                  <select
                    aria-label={`Protocol for ${link.targetProject.name}`}
                    value={editProtocol}
                    onChange={(event) => setEditProtocol(event.target.value as "http" | "ws")}
                    className="rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-1.5 font-mono text-xs text-zinc-100 outline-none focus:border-emerald-400"
                  >
                    <option value="http">http</option>
                    <option value="ws">ws</option>
                  </select>
                ) : (
                  <span className="w-fit rounded-full border border-violet-300/20 bg-violet-300/10 px-2 py-1 font-mono text-[10px] text-violet-200">{link.protocol}</span>
                )}
                <span className="min-w-0 truncate font-mono text-zinc-400" title={link.resolvedUrl}>{link.resolvedUrl}</span>
                <div className="flex justify-end gap-2">
                  <button type="button" onClick={() => void copyUrl(link)} className="rounded-md border border-zinc-700 px-2 py-1 text-zinc-400 hover:bg-zinc-800">
                    {copiedId === link.id ? "Copied" : "Copy"}
                  </button>
                  {editingLinkId === link.id ? (
                    <>
                      <button type="button" disabled={savingLinkId === link.id} onClick={() => void saveLink(link.id)} className="rounded-md border border-emerald-400/20 px-2 py-1 text-emerald-200 hover:bg-emerald-400/10 disabled:opacity-50">
                        {savingLinkId === link.id ? "Saving..." : "Save"}
                      </button>
                      <button type="button" disabled={savingLinkId === link.id} onClick={() => { setEditingLinkId(""); setLinkEditError(""); }} className="rounded-md border border-zinc-700 px-2 py-1 text-zinc-400 hover:bg-zinc-800 disabled:opacity-50">
                        Cancel
                      </button>
                    </>
                  ) : (
                    <button type="button" onClick={() => editLink(link)} className="rounded-md border border-zinc-700 px-2 py-1 text-zinc-400 hover:bg-zinc-800">
                      Edit
                    </button>
                  )}
                  <button type="button" disabled={deletingId === link.id} onClick={() => void deleteLink(link.id)} className="rounded-md border border-rose-400/20 px-2 py-1 text-rose-300 hover:bg-rose-400/10 disabled:opacity-50">
                    {deletingId === link.id ? "Removing..." : "Delete"}
                  </button>
                </div>
                {editingLinkId === link.id && linkEditError && (
                  <p role="alert" className="text-xs text-rose-300 sm:col-span-5">{linkEditError}</p>
                )}
              </div>
            ))}
          </div>
        )}

        <form onSubmit={createLink} className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(130px,0.7fr)_auto] sm:items-end">
          <label className="block text-xs font-medium text-zinc-300">Target project
            <select required value={targetProjectId} onChange={(event) => setTargetProjectId(event.target.value)} className={inputClass}>
              <option value="">Select project</option>
              {projects.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.name} · {project.dnsName ?? project.slug}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-xs font-medium text-zinc-300">Environment key
            <input
              required
              value={envKey}
              onChange={(event) => setEnvKey(event.target.value.trim().toUpperCase())}
              className={`${inputClass} font-mono`}
              placeholder="API_URL"
            />
          </label>
          <button type="submit" disabled={submitting || !targetProjectId || !envKey} className="rounded-lg bg-emerald-400 px-4 py-2.5 text-xs font-semibold text-zinc-950 disabled:cursor-not-allowed disabled:opacity-50">
            {submitting ? "Adding..." : "Add Link"}
          </button>
        </form>
      </div>
    </section>
  );
}
