"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { GitHubBranch, GitHubRepoSummary } from "@olivia/shared";

const inputClass =
  "mt-1.5 w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2.5 text-sm text-zinc-100 outline-none placeholder:text-zinc-600 focus:border-emerald-400";

export default function GitHubRepositoryPicker({
  name,
  repoUrl,
  branch,
  connectedNotice = false,
  onNameChange,
  onRepoUrlChange,
  onBranchChange,
}: {
  name: string;
  repoUrl: string;
  branch: string;
  connectedNotice?: boolean;
  onNameChange: (value: string) => void;
  onRepoUrlChange: (value: string) => void;
  onBranchChange: (value: string) => void;
}) {
  const [source, setSource] = useState<"github" | "manual">("github");
  const [repos, setRepos] = useState<GitHubRepoSummary[]>([]);
  const [connected, setConnected] = useState(false);
  const [loadingRepos, setLoadingRepos] = useState(true);
  const [repoError, setRepoError] = useState("");
  const [search, setSearch] = useState("");
  const [selectedRepo, setSelectedRepo] = useState<GitHubRepoSummary | null>(null);
  const [branches, setBranches] = useState<GitHubBranch[]>([]);
  const [loadingBranches, setLoadingBranches] = useState(false);
  const [branchError, setBranchError] = useState("");

  const loadRepos = useCallback(async () => {
    setLoadingRepos(true);
    setRepoError("");
    try {
      const response = await fetch("/api/github/repos", { cache: "no-store" });
      const result = await response.json().catch(() => null) as {
        connected?: boolean;
        repos?: GitHubRepoSummary[];
        error?: string;
      } | null;
      if (!response.ok || !result) {
        throw new Error(result?.error ?? "Could not load GitHub repositories.");
      }
      const nextRepos = result.repos ?? [];
      setConnected(Boolean(result.connected));
      setRepos(nextRepos);
    } catch (loadError) {
      setRepoError(loadError instanceof Error ? loadError.message : "Could not load GitHub repositories.");
    } finally {
      setLoadingRepos(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadRepos(), 0);
    return () => window.clearTimeout(timer);
  }, [loadRepos]);

  useEffect(() => {
    if (!selectedRepo) return;
    const [owner, repo] = selectedRepo.fullName.split("/");
    if (!owner || !repo) return;
    const controller = new AbortController();
    async function loadBranches() {
      setLoadingBranches(true);
      setBranchError("");
      try {
        const response = await fetch(
          `/api/github/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/branches`,
          { cache: "no-store", signal: controller.signal },
        );
        const result = await response.json().catch(() => null) as {
          branches?: GitHubBranch[];
          error?: string;
        } | null;
        if (!response.ok || !result) {
          throw new Error(result?.error ?? "Could not load repository branches.");
        }
        setBranches(result.branches ?? []);
      } catch (loadError) {
        if (!controller.signal.aborted) {
          setBranchError(loadError instanceof Error ? loadError.message : "Could not load repository branches.");
        }
      } finally {
        if (!controller.signal.aborted) setLoadingBranches(false);
      }
    }
    void loadBranches();
    return () => controller.abort();
  }, [selectedRepo]);

  const filteredRepos = useMemo(() => {
    const normalizedSearch = search.trim().toLowerCase();
    return normalizedSearch
      ? repos.filter((repo) => repo.fullName.toLowerCase().includes(normalizedSearch))
      : repos;
  }, [repos, search]);

  function selectRepo(repo: GitHubRepoSummary) {
    setSelectedRepo(repo);
    setBranches([]);
    setBranchError("");
    setLoadingBranches(true);
    onRepoUrlChange(repo.cloneUrl);
    onBranchChange(repo.defaultBranch);
    if (!name.trim()) onNameChange(repo.name);
  }

  return (
    <div className="space-y-3">
      {connectedNotice && (
        <p className="rounded-lg border border-emerald-300/15 bg-emerald-300/5 px-3 py-2 text-xs text-emerald-200">
          GitHub is connected. Your available repositories have been refreshed.
        </p>
      )}
      <div className="inline-flex rounded-lg border border-zinc-700 bg-zinc-950 p-1">
        {(["github", "manual"] as const).map((option) => (
          <button
            key={option}
            type="button"
            aria-pressed={source === option}
            onClick={() => setSource(option)}
            className={`rounded-md px-3 py-1.5 text-xs transition ${source === option ? "bg-emerald-400 text-zinc-950" : "text-zinc-400 hover:text-zinc-200"}`}
          >
            {option === "github" ? "GitHub" : "Manual Git URL"}
          </button>
        ))}
      </div>

      {source === "manual" ? (
        <>
          <label className="block text-xs font-medium text-zinc-300">Git repository URL
            <input required type="url" value={repoUrl} onChange={(event) => onRepoUrlChange(event.target.value)} className={inputClass} placeholder="https://github.com/acme/project" />
          </label>
          <label className="block text-xs font-medium text-zinc-300">Branch
            <input required value={branch} onChange={(event) => onBranchChange(event.target.value)} className={inputClass} />
          </label>
        </>
      ) : (
        <div className="space-y-3">
          {repoError && (
            <p role="alert" className="text-xs text-rose-300">
              {repoError} <button type="button" onClick={() => void loadRepos()} className="underline">Retry</button>
            </p>
          )}
          {loadingRepos ? (
            <div className="h-20 animate-pulse rounded-xl border border-zinc-800 bg-zinc-950/50" />
          ) : !connected || repos.length === 0 ? (
            <div className="rounded-xl border border-zinc-800 bg-zinc-950/40 p-4">
              <p className="text-xs text-zinc-500">Connect GitHub to choose from your repositories.</p>
              <a
                href="https://github.com/apps/olivia-paas-harsh/installations/new"
                className="mt-3 inline-flex rounded-lg border border-emerald-400/20 bg-emerald-400/10 px-3 py-2 text-xs font-medium text-emerald-200 hover:bg-emerald-400/15"
              >
                Connect GitHub
              </a>
            </div>
          ) : (
            <>
              <label className="block text-xs font-medium text-zinc-300">Search repositories
                <input value={search} onChange={(event) => setSearch(event.target.value)} className={inputClass} placeholder="Search by owner or repository" />
              </label>
              <div className="max-h-48 divide-y divide-zinc-800 overflow-y-auto rounded-xl border border-zinc-800">
                {filteredRepos.map((repo) => (
                  <button
                    key={repo.id}
                    type="button"
                    onClick={() => selectRepo(repo)}
                    className={`flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left hover:bg-zinc-800/60 ${selectedRepo?.id === repo.id ? "bg-emerald-400/5" : ""}`}
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-xs font-medium text-zinc-200">{repo.fullName}</span>
                      <span className="mt-1 block font-mono text-[10px] text-zinc-500">Default branch: {repo.defaultBranch}</span>
                    </span>
                    {repo.private && <span className="shrink-0 rounded-full border border-zinc-700 px-2 py-0.5 text-[10px] text-zinc-400">Private</span>}
                  </button>
                ))}
                {filteredRepos.length === 0 && <p className="px-3 py-4 text-xs text-zinc-600">No repositories match your search.</p>}
              </div>
              {selectedRepo && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="block text-xs font-medium text-zinc-300">Selected repository
                    <input readOnly value={selectedRepo.fullName} className={`${inputClass} text-zinc-400`} />
                  </label>
                  <label className="block text-xs font-medium text-zinc-300">Branch
                    <select
                      required
                      value={branch}
                      onChange={(event) => onBranchChange(event.target.value)}
                      disabled={loadingBranches}
                      className={inputClass}
                    >
                      <option value={selectedRepo.defaultBranch}>{loadingBranches ? "Loading branches…" : selectedRepo.defaultBranch}</option>
                      {branches.filter((item) => item.name !== selectedRepo.defaultBranch).map((item) => (
                        <option key={item.name} value={item.name}>{item.name}</option>
                      ))}
                    </select>
                    {branchError && <span role="alert" className="mt-1 block text-[10px] text-rose-300">{branchError}</span>}
                  </label>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
