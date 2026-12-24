"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { formatDate, formatDateTime } from "@/lib/date-format";
import { ServiceLinksPanel } from "@/components/projects/ServiceLinksPanel";

type Deployment = {
  id: string;
  status: string;
  startedAt: string;
  finishedAt: string | null;
  errorMsg: string | null;
  commitSha: string | null;
};

type LinkedDatabase = {
  id: string;
  databaseId: string;
  envKey: string;
  database: { id: string; name: string; engine: string; status: string; nodeId: string };
};
type DatabaseOption = LinkedDatabase["database"];
type DatabaseLinkRow = { id: number; databaseId: string; envKey: string };
type EnvVarEditorRow = { id: number; key: string; value: string; isExisting: boolean };

type ContainerRuntimeStatus =
  | "running"
  | "exited"
  | "paused"
  | "restarting"
  | "dead"
  | "missing"
  | "unreachable"
  | "not_deployed";

export type ProjectDetails = {
  id: string;
  name: string;
  subdomain: string;
  repoUrl: string;
  branch: string;
  hostPort: number;
  containerPort: number;
  containerId: string | null;
  containerStatus?: { status: ContainerRuntimeStatus; running: boolean };
  node: { id: string; name: string; tailscaleIp: string; status: string };
  deployments: Deployment[];
  envVars: Array<{ id: string; key: string; createdAt: string }>;
  databaseLinks: LinkedDatabase[];
  workspaceId: string | null;
};

type LogStream = "build" | "runtime";
type StreamStatus = "Connected" | "Connecting" | "Disconnected";

function getPreferredLogStream(project: ProjectDetails): LogStream {
  const latestDeployment = project.deployments[0];
  const activelyDeploying = ["QUEUED", "BUILDING", "DEPLOYING"].includes(
    latestDeployment?.status ?? ""
  );

  if (!project.containerId || activelyDeploying) return "build";
  return "runtime";
}

const deploymentStatusClass: Record<string, string> = {
  QUEUED: "border-amber-300/20 bg-amber-300/10 text-amber-200",
  BUILDING: "border-cyan-300/20 bg-cyan-300/10 text-cyan-200",
  DEPLOYING: "border-violet-300/20 bg-violet-300/10 text-violet-200",
  LIVE: "border-emerald-300/20 bg-emerald-300/10 text-emerald-200",
  FAILED: "border-rose-300/20 bg-rose-300/10 text-rose-200",
};

function StatusBadge({ status }: { status: string }) {
  return (
    <span className={`inline-flex rounded-full border px-2.5 py-1 font-mono text-[10px] font-semibold tracking-wide ${deploymentStatusClass[status] ?? "border-zinc-700 bg-zinc-800 text-zinc-400"}`}>
      {status}
    </span>
  );
}

function ContainerRuntimeBadge({
  containerStatus,
}: {
  containerStatus: NonNullable<ProjectDetails["containerStatus"]>;
}) {
  const presentation: Record<
    ContainerRuntimeStatus,
    { label: string; className: string; dotClassName: string }
  > = {
    running: {
      label: "Running",
      className: "border-emerald-300/25 bg-emerald-300/10 text-emerald-200",
      dotClassName: "bg-emerald-400",
    },
    exited: {
      label: "Stopped",
      className: "border-amber-300/20 bg-amber-300/10 text-amber-200",
      dotClassName: "bg-amber-300",
    },
    paused: {
      label: "Paused",
      className: "border-yellow-300/20 bg-yellow-300/10 text-yellow-200",
      dotClassName: "bg-yellow-300",
    },
    restarting: {
      label: "Restarting",
      className: "border-yellow-300/20 bg-yellow-300/10 text-yellow-200",
      dotClassName: "bg-yellow-300",
    },
    not_deployed: {
      label: "Not Deployed",
      className: "border-zinc-700 bg-zinc-800 text-zinc-400",
      dotClassName: "bg-zinc-500",
    },
    missing: {
      label: "Unavailable",
      className: "border-rose-300/20 bg-rose-300/10 text-rose-200",
      dotClassName: "bg-rose-400",
    },
    unreachable: {
      label: "Unavailable",
      className: "border-rose-300/20 bg-rose-300/10 text-rose-200",
      dotClassName: "bg-rose-400",
    },
    dead: {
      label: "Unavailable",
      className: "border-rose-300/20 bg-rose-300/10 text-rose-200",
      dotClassName: "bg-rose-400",
    },
  };
  const state = presentation[containerStatus.status];

  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-mono text-[10px] font-semibold tracking-wide ${state.className}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${state.dotClassName}`} />
      Container: {state.label}
    </span>
  );
}

export default function ProjectDetailClient({
  projectId,
  initialProject,
}: {
  projectId: string;
  initialProject: ProjectDetails;
}) {
  const router = useRouter();
  const terminalRef = useRef<HTMLDivElement>(null);
  const [project, setProject] = useState<ProjectDetails | null>(initialProject);
  const projectRef = useRef<ProjectDetails | null>(initialProject);
  const [selectedDeploymentId, setSelectedDeploymentId] = useState(initialProject.deployments[0]?.id ?? "");
  const [selectedLogStream, setSelectedLogStream] = useState<LogStream>(() => getPreferredLogStream(initialProject));
  const [logBuffers, setLogBuffers] = useState<Record<LogStream, string[]>>({ build: [], runtime: [] });
  const [connectionStatus, setConnectionStatus] = useState<{ url: string; status: StreamStatus } | null>(null);
  const [followTail, setFollowTail] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [pendingAction, setPendingAction] = useState<"start" | "stop" | "restart" | null>(null);
  const [actionPending, setActionPending] = useState("");
  const [actionError, setActionError] = useState("");
  const [editingConfiguration, setEditingConfiguration] = useState(false);
  const [configRepoUrl, setConfigRepoUrl] = useState("");
  const [configBranch, setConfigBranch] = useState("");
  const [savingConfiguration, setSavingConfiguration] = useState(false);
  const [configurationError, setConfigurationError] = useState("");
  const [configurationSaved, setConfigurationSaved] = useState(false);
  const [editingDatabaseLinks, setEditingDatabaseLinks] = useState(false);
  const [databaseOptions, setDatabaseOptions] = useState<DatabaseOption[]>([]);
  const [databaseLinkRows, setDatabaseLinkRows] = useState<DatabaseLinkRow[]>([]);
  const [databaseLinkCounter, setDatabaseLinkCounter] = useState(0);
  const [savingDatabaseLinks, setSavingDatabaseLinks] = useState(false);
  const [editingEnvVars, setEditingEnvVars] = useState(false);
  const [envVarRows, setEnvVarRows] = useState<EnvVarEditorRow[]>([]);
  const [envVarCounter, setEnvVarCounter] = useState(0);
  const [savingEnvVars, setSavingEnvVars] = useState(false);
  const [envVarError, setEnvVarError] = useState("");
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [forceDelete, setForceDelete] = useState(false);
  const latestDeploymentStatus = project?.deployments[0]?.status ?? "";
  const isDeploying = actionPending === "deploy" ||
    ["QUEUED", "BUILDING", "DEPLOYING"].includes(latestDeploymentStatus);
  const buildLogs = logBuffers.build;
  const buildTabDisabled = !isDeploying && buildLogs.length === 0;
  const runtimeTabDisabled = isDeploying || !project?.containerId;
  let activeLogStream = selectedLogStream;
  if (isDeploying) {
    activeLogStream = "build";
  } else if (buildTabDisabled && !runtimeTabDisabled) {
    activeLogStream = "runtime";
  } else if (runtimeTabDisabled && !buildTabDisabled) {
    activeLogStream = "build";
  } else if (buildTabDisabled && runtimeTabDisabled) {
    activeLogStream = "build";
  }

  const loadProject = useCallback(async () => {
    setError("");
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}`, { cache: "no-store" });
      if (response.status === 404) {
        projectRef.current = null;
        setProject(null);
        setError("Project not found or you do not have access to it.");
        return;
      }
      if (!response.ok) throw new Error("Could not load project details.");
      const data = await response.json() as ProjectDetails;
      const updatedProject: ProjectDetails = {
        ...data,
        containerStatus: data.containerStatus ?? projectRef.current?.containerStatus ?? {
          status: "not_deployed",
          running: false,
        },
      };
      projectRef.current = updatedProject;
      setProject(updatedProject);
      setSelectedLogStream(getPreferredLogStream(updatedProject));
      setSelectedDeploymentId((current) => current || data.deployments[0]?.id || "");
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load project details.");
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  const activeStreamUrl = activeLogStream === "build"
    ? selectedDeploymentId
      ? `/api/deployments/${encodeURIComponent(selectedDeploymentId)}/logs`
      : null
    : project?.containerId
      ? `/api/projects/${encodeURIComponent(projectId)}/logs`
      : null;
  const activeStreamKey = activeStreamUrl
    ? `${activeStreamUrl}:${project?.containerId ?? ""}`
    : null;

  useEffect(() => {
    if (!activeStreamUrl || !activeStreamKey) return;

    let active = true;
    const source = new EventSource(activeStreamUrl);
    source.onopen = () => {
      if (active) setConnectionStatus({ url: activeStreamKey, status: "Connected" });
    };
    source.onerror = () => {
      if (active) setConnectionStatus({ url: activeStreamKey, status: "Disconnected" });
    };
    source.addEventListener("log", (event: Event) => {
      if (!active) return;
      const data = (event as MessageEvent<string>).data;
      const lines = data.split(/\r?\n/);
      if (/\r?\n$/.test(data)) lines.pop();
      setLogBuffers((current) => ({
        ...current,
        [activeLogStream]: [...current[activeLogStream], ...lines].slice(-500),
      }));
    });
    if (activeLogStream === "build") {
      source.addEventListener("done", () => {
        if (!active) return;
        source.close();
        setConnectionStatus({ url: activeStreamKey, status: "Disconnected" });
        void loadProject();
      });
    }
    return () => {
      active = false;
      source.close();
    };
  }, [activeLogStream, activeStreamKey, activeStreamUrl, loadProject, project?.containerId]);

  useEffect(() => {
    if (followTail && terminalRef.current) {
      terminalRef.current.scrollTop = terminalRef.current.scrollHeight;
    }
  }, [followTail, logBuffers]);

  async function runAction(action: "start" | "stop" | "restart" | "deploy") {
    const isContainerAction = action !== "deploy";
    if (isContainerAction) {
      setPendingAction(action);
      setSelectedLogStream("runtime");
      setLogBuffers((current) => ({ ...current, build: [] }));
    } else {
      setActionPending(action);
      setSelectedLogStream("build");
    }
    setActionError("");
    try {
      const response = action === "deploy"
        ? await fetch(`/api/projects/${encodeURIComponent(projectId)}/deploy`, { method: "POST" })
        : await fetch(`/api/projects/${encodeURIComponent(projectId)}/container`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ action }),
          });
      const result = await response.json().catch(() => ({})) as { error?: string; deployment?: Deployment };
      if (!response.ok) throw new Error(result.error ?? `Could not ${action} project.`);
      await loadProject();
      if (isContainerAction) router.refresh();
      if (result.deployment?.id) {
        setLogBuffers((current) => ({ ...current, build: [] }));
        setSelectedLogStream("build");
        setSelectedDeploymentId(result.deployment.id);
      }
    } catch (actionFailure) {
      setActionError(actionFailure instanceof Error ? actionFailure.message : "Project action failed.");
    } finally {
      if (isContainerAction) {
        setPendingAction(null);
      } else {
        setActionPending("");
      }
    }
  }

  function editProjectConfiguration() {
    if (!project) return;
    setConfigRepoUrl(project.repoUrl);
    setConfigBranch(project.branch);
    setConfigurationError("");
    setConfigurationSaved(false);
    setEditingConfiguration(true);
  }

  async function saveProjectConfiguration(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSavingConfiguration(true);
    setConfigurationError("");
    setConfigurationSaved(false);
    const repoUrl = configRepoUrl.trim();
    const branch = configBranch.trim();
    const updates = {
      ...(repoUrl ? { repoUrl } : {}),
      ...(branch ? { branch } : {}),
    };
    if (Object.keys(updates).length === 0) {
      setConfigurationError("Enter a repository URL or branch.");
      setSavingConfiguration(false);
      return;
    }

    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(updates),
      });
      const result = await response.json().catch(() => null) as { error?: string } | null;
      if (!response.ok) throw new Error(result?.error ?? "Could not update project configuration.");
      setEditingConfiguration(false);
      setConfigurationSaved(true);
      await loadProject();
    } catch (saveError) {
      setConfigurationError(saveError instanceof Error ? saveError.message : "Could not update project configuration.");
    } finally {
      setSavingConfiguration(false);
    }
  }

  function selectDeployment(id: string) {
    setLogBuffers((current) => ({ ...current, build: [] }));
    setSelectedLogStream("build");
    setSelectedDeploymentId(id);
  }

  async function deleteProject() {
    setActionPending("delete");
    setActionError("");
    try {
      const force = forceDelete ? "?force=true" : "";
      const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}${force}`, { method: "DELETE" });
      const result = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(result.error ?? "Could not delete project.");
      router.push("/dashboard");
    } catch (deleteFailure) {
      setActionError(deleteFailure instanceof Error ? deleteFailure.message : "Could not delete project.");
      setActionPending("");
    }
  }

  async function editDatabaseLinks() {
    setActionError("");
    try {
      const currentProject = projectRef.current;
      if (!currentProject) return;
      const response = await fetch("/api/databases?project-link-options", { cache: "no-store" });
      if (!response.ok) throw new Error("Could not load managed databases.");
      const result = await response.json() as { databases: DatabaseOption[] };
      setDatabaseOptions(result.databases);
      setDatabaseLinkRows(currentProject.databaseLinks.map((link, index) => ({
        id: index,
        databaseId: link.databaseId,
        envKey: link.envKey,
      })));
      setDatabaseLinkCounter(currentProject.databaseLinks.length);
      setEditingDatabaseLinks(true);
    } catch (loadError) {
      setActionError(loadError instanceof Error ? loadError.message : "Could not load managed databases.");
    }
  }

  function updateDatabaseLink(id: number, field: "databaseId" | "envKey", value: string) {
    setDatabaseLinkRows((rows) => rows.map((row) => row.id === id
      ? { ...row, [field]: field === "envKey" ? value.toUpperCase() : value }
      : row));
  }

  const databaseLinkKeys = databaseLinkRows.map((link) => link.envKey.trim());
  const invalidDatabaseLinks = databaseLinkRows.some((link, index) =>
    !link.databaseId ||
    !databaseOptions.some((database) => database.id === link.databaseId && database.nodeId === project?.node.id) ||
    !/^[A-Z_][A-Z0-9_]*$/.test(link.envKey) ||
    databaseLinkKeys.indexOf(link.envKey.trim()) !== index ||
    databaseLinkRows.some((other, otherIndex) => otherIndex !== index && other.databaseId === link.databaseId)
  );

  async function saveDatabaseLinks(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSavingDatabaseLinks(true);
    setActionError("");
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          databaseLinks: databaseLinkRows.map(({ databaseId, envKey }) => ({ databaseId, envKey })),
        }),
      });
      const result = await response.json().catch(() => null) as { error?: string } | null;
      if (!response.ok) throw new Error(result?.error ?? "Could not update linked databases.");
      setEditingDatabaseLinks(false);
      await loadProject();
    } catch (saveError) {
      setActionError(saveError instanceof Error ? saveError.message : "Could not update linked databases.");
    } finally {
      setSavingDatabaseLinks(false);
    }
  }

  function editEnvVars() {
    const currentProject = projectRef.current;
    if (!currentProject) return;
    setEnvVarRows(currentProject.envVars.map((variable, index) => ({
      id: index,
      key: variable.key.trim().toUpperCase(),
      value: "",
      isExisting: true,
    })));
    setEnvVarCounter(currentProject.envVars.length);
    setEnvVarError("");
    setEditingEnvVars(true);
  }

  function updateEnvVar(id: number, field: "key" | "value", value: string) {
    setEnvVarRows((rows) => rows.map((row) => row.id === id
      ? { ...row, [field]: field === "key" ? value.trim().toUpperCase() : value }
      : row));
  }

  const normalizedEnvVarKeys = envVarRows.map((row) => row.key.trim().toUpperCase());
  const invalidEnvVars = envVarRows.some((row, index) =>
    !/^[A-Z_][A-Z0-9_]*$/.test(row.key) ||
    normalizedEnvVarKeys.indexOf(row.key.trim().toUpperCase()) !== index ||
    (!row.isExisting && !row.value)
  );

  function cancelEnvVarEdit() {
    setEditingEnvVars(false);
    setEnvVarRows([]);
    setEnvVarError("");
  }

  async function saveEnvVars(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSavingEnvVars(true);
    setEnvVarError("");
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          envVars: envVarRows.map(({ key, value }) => ({ key, value })),
        }),
      });
      const result = await response.json().catch(() => null) as { error?: string } | null;
      if (!response.ok) throw new Error(result?.error ?? "Could not update environment variables.");
      setEditingEnvVars(false);
      setEnvVarRows([]);
      await loadProject();
    } catch (saveError) {
      setEnvVarError(saveError instanceof Error ? saveError.message : "Could not update environment variables.");
    } finally {
      setSavingEnvVars(false);
    }
  }

  if (loading) {
    return <div className="h-64 animate-pulse rounded-2xl border border-zinc-800 bg-zinc-900/50" />;
  }
  if (!project) {
    return (
      <div className="rounded-2xl border border-zinc-800 bg-zinc-900/40 p-8">
        <p className="text-sm text-rose-200">{error || "Project unavailable."}</p>
        <Link href="/dashboard" className="mt-4 inline-block text-sm text-emerald-300 hover:text-emerald-200">← Back to projects</Link>
      </div>
    );
  }

  const selectedDeployment = project.deployments.find((deployment) => deployment.id === selectedDeploymentId);
  const logs = logBuffers[activeLogStream];
  const displayedStreamStatus: StreamStatus = !activeStreamUrl
    ? "Disconnected"
    : connectionStatus?.url === activeStreamKey
      ? connectionStatus.status
      : "Connecting";
  const containerStatus = project.containerStatus ?? {
    status: "not_deployed" as const,
    running: false,
  };
  const streamStatusClass = displayedStreamStatus === "Connected"
    ? "animate-pulse bg-emerald-400"
    : displayedStreamStatus === "Connecting"
      ? "bg-amber-400"
      : "bg-zinc-500";

  return (
    <div>
      <Link href="/dashboard" className="text-xs text-zinc-500 transition hover:text-zinc-300">← All projects</Link>
      <div className="mt-4 flex flex-wrap items-start justify-between gap-5">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-3xl font-semibold tracking-tight">{project.name}</h1>
            <span className="text-[10px] font-medium uppercase tracking-wide text-zinc-500">Deployment:</span>
            <StatusBadge status={selectedDeployment?.status ?? "NOT DEPLOYED"} />
            <ContainerRuntimeBadge containerStatus={containerStatus} />
          </div>
          <a href={`https://${project.subdomain}.dragoleo.site`} target="_blank" rel="noreferrer" className="mt-2 inline-block font-mono text-sm text-cyan-300 hover:text-cyan-200">
            {project.subdomain}.dragoleo.site ↗
          </a>
        </div>
        <div className="flex flex-wrap gap-2">
          {(["start", "stop", "restart"] as const).map((action) => (
            <button
              key={action}
              type="button"
              disabled={
                pendingAction !== null ||
                actionPending !== "" ||
                (action === "start" && (containerStatus.running || containerStatus.status === "not_deployed")) ||
                (action === "stop" && !containerStatus.running)
              }
              onClick={() => void runAction(action)}
              className="rounded-lg border border-zinc-700 px-3 py-2 text-xs font-medium capitalize text-zinc-300 transition hover:border-zinc-500 hover:bg-zinc-900 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {pendingAction === action
                ? action === "start" ? "Starting…" : action === "stop" ? "Stopping…" : "Restarting…"
                : action}
            </button>
          ))}
          <button type="button" disabled={pendingAction !== null || !!actionPending} onClick={() => void runAction("deploy")} className="rounded-lg bg-emerald-400 px-3.5 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-300 disabled:opacity-50">
            {actionPending === "deploy" ? "Deploying…" : "Redeploy"}
          </button>
          <button type="button" disabled={pendingAction !== null || !!actionPending} onClick={() => setDeleteOpen(true)} className="rounded-lg border border-rose-400/20 px-3 py-2 text-xs font-medium text-rose-300 transition hover:bg-rose-400/10 disabled:opacity-50">
            Delete
          </button>
        </div>
      </div>
      {actionError && <p role="alert" className="mt-4 rounded-lg border border-rose-400/20 bg-rose-400/5 px-3 py-2 text-sm text-rose-200">{actionError}</p>}
      {error && <p role="alert" className="mt-4 text-sm text-rose-200">{error}</p>}

      <div className="mt-7 grid gap-5 xl:grid-cols-[minmax(0,1.65fr)_minmax(280px,0.8fr)]">
        <section className="overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900/45">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800 px-4 py-3.5 sm:px-5">
            <div className="flex flex-wrap items-center gap-3">
              <div role="tablist" aria-label="Log streams" className="flex items-center gap-1">
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeLogStream === "build"}
                  disabled={buildTabDisabled}
                  title={buildTabDisabled ? "Available during deployments" : undefined}
                  onClick={() => setSelectedLogStream("build")}
                  className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition ${activeLogStream === "build" ? "bg-zinc-800 text-zinc-100" : "text-zinc-500 hover:text-zinc-300"} disabled:cursor-not-allowed disabled:opacity-40`}
                >
                  Build output
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeLogStream === "runtime"}
                  disabled={runtimeTabDisabled}
                  title={isDeploying
                    ? "Runtime logs unlock once deployment finishes"
                    : !project.containerId
                      ? "Runtime logs require an active container."
                      : undefined}
                  onClick={() => setSelectedLogStream("runtime")}
                  className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition ${activeLogStream === "runtime" ? "bg-zinc-800 text-zinc-100" : "text-zinc-500 hover:text-zinc-300"} disabled:cursor-not-allowed disabled:opacity-40`}
                >
                  Runtime logs
                </button>
              </div>
              <div className="flex items-center gap-2 text-xs text-zinc-500" role="status" aria-live="polite">
                <span className={`h-2 w-2 rounded-full ${streamStatusClass}`} />
                {displayedStreamStatus}
              </div>
            </div>
            <div className="flex items-center gap-3">
              {activeLogStream === "build" && selectedDeployment && <span className="font-mono text-[10px] text-zinc-600">{selectedDeployment.id}</span>}
              <button
                type="button"
                onClick={() => {
                  setLogBuffers((current) => ({ ...current, [activeLogStream]: [] }));
                  if (activeLogStream === "build" && !isDeploying && project.containerId) {
                    setSelectedLogStream("runtime");
                  }
                }}
                className="text-xs text-zinc-500 transition hover:text-zinc-200"
              >
                Clear
              </button>
              <button
                type="button"
                aria-pressed={followTail}
                onClick={() => setFollowTail((current) => !current)}
                className={`text-xs transition ${followTail ? "text-emerald-300" : "text-zinc-500 hover:text-zinc-200"}`}
              >
                Follow tail
              </button>
            </div>
          </div>
          <div ref={terminalRef} className="h-[390px] overflow-auto bg-[#080b0b] p-4 font-mono text-xs leading-6 sm:p-5">
            {logs.length > 0 ? logs.map((line, index) => (
              <div key={`${index}-${line.slice(0, 12)}`} className="break-all whitespace-pre-wrap text-zinc-300">
                <span className="mr-3 select-none text-zinc-700">{String(index + 1).padStart(3, "0")}</span>{line || " "}
              </div>
            )) : (
              <p className="text-zinc-600">
                {activeLogStream === "runtime"
                  ? "Waiting for runtime logs…"
                  : !isDeploying
                    ? "Build output is available during deployments."
                  : selectedDeploymentId
                    ? "Waiting for build output…"
                    : "Select a deployment to view its logs."}
              </p>
            )}
          </div>
        </section>

        <section className="rounded-2xl border border-zinc-800 bg-zinc-900/45 p-5">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-sm font-semibold">Project configuration</h2>
            {!editingConfiguration && (
              <button type="button" onClick={editProjectConfiguration} className="text-xs text-emerald-300 hover:text-emerald-200">
                Edit
              </button>
            )}
          </div>
          {editingConfiguration ? (
            <form onSubmit={saveProjectConfiguration} className="mt-4">
              <dl className="space-y-3 text-xs">
                <div className="grid gap-2 sm:grid-cols-[100px_minmax(0,1fr)] sm:items-center">
                  <dt className="text-zinc-500">Repository</dt>
                  <dd><input aria-label="Repository URL" type="url" value={configRepoUrl} onChange={(event) => setConfigRepoUrl(event.target.value)} className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 font-mono text-xs text-zinc-100 outline-none placeholder:text-zinc-600 focus:border-emerald-400" /></dd>
                </div>
                <div className="grid gap-2 sm:grid-cols-[100px_minmax(0,1fr)] sm:items-center">
                  <dt className="text-zinc-500">Branch</dt>
                  <dd><input aria-label="Branch" value={configBranch} onChange={(event) => setConfigBranch(event.target.value)} className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 font-mono text-xs text-zinc-100 outline-none placeholder:text-zinc-600 focus:border-emerald-400" /></dd>
                </div>
                <div className="flex justify-between gap-3"><dt className="text-zinc-500">Server node</dt><dd className="text-right text-zinc-300">{project.node.name}</dd></div>
                <div className="flex justify-between gap-3"><dt className="text-zinc-500">Ports</dt><dd className="font-mono text-zinc-300">{project.hostPort} → {project.containerPort}</dd></div>
                <div className="flex justify-between gap-3"><dt className="text-zinc-500">Container</dt><dd className="font-mono text-zinc-300">{project.containerId?.slice(0, 12) ?? "Not running"}</dd></div>
              </dl>
              {configurationError && <p role="alert" className="mt-3 text-xs text-rose-300">{configurationError}</p>}
              <div className="mt-4 flex justify-end gap-2">
                <button type="button" disabled={savingConfiguration} onClick={() => { setEditingConfiguration(false); setConfigurationError(""); }} className="rounded-lg border border-zinc-700 px-3 py-2 text-xs text-zinc-300 hover:bg-zinc-800 disabled:opacity-50">Cancel</button>
                <button type="submit" disabled={savingConfiguration} className="rounded-lg bg-emerald-400 px-3 py-2 text-xs font-semibold text-zinc-950 hover:bg-emerald-300 disabled:opacity-50">{savingConfiguration ? "Saving..." : "Save"}</button>
              </div>
            </form>
          ) : (
            <dl className="mt-4 space-y-3 text-xs">
              <div className="flex justify-between gap-3"><dt className="text-zinc-500">Repository</dt><dd className="max-w-[65%] truncate text-right text-zinc-300" title={project.repoUrl}>{project.repoUrl.replace(/^https?:\/\/(www\.)?/, "")}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-zinc-500">Branch</dt><dd className="font-mono text-zinc-300">{project.branch}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-zinc-500">Server node</dt><dd className="text-right text-zinc-300">{project.node.name}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-zinc-500">Ports</dt><dd className="font-mono text-zinc-300">{project.hostPort} → {project.containerPort}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-zinc-500">Container</dt><dd className="font-mono text-zinc-300">{project.containerId?.slice(0, 12) ?? "Not running"}</dd></div>
            </dl>
          )}
          {configurationSaved && <p className="mt-3 text-[11px] text-zinc-500">Changes take effect on the next redeploy.</p>}
          <div className="mt-6 border-t border-zinc-800 pt-4">
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-xs font-semibold text-zinc-300">Environment variable keys</h3>
              {!editingEnvVars && (
                <button type="button" onClick={editEnvVars} className="text-xs text-emerald-300 hover:text-emerald-200">
                  Edit vars
                </button>
              )}
            </div>
            <p className="mt-1 text-[11px] text-zinc-600">Values are encrypted and never sent to the browser.</p>
            {editingEnvVars ? (
              <form onSubmit={saveEnvVars} className="mt-3 space-y-2">
                {envVarRows.map((row) => (
                  <div key={row.id} className="grid gap-2 sm:grid-cols-[minmax(0,0.8fr)_minmax(0,1fr)_auto]">
                    {row.isExisting ? (
                      <span className="flex items-center rounded-lg border border-zinc-800 bg-zinc-950/60 px-3 py-2 font-mono text-xs text-zinc-300">
                        {row.key}
                      </span>
                    ) : (
                      <input
                        aria-label="Environment variable key"
                        required
                        value={row.key}
                        onChange={(event) => updateEnvVar(row.id, "key", event.target.value)}
                        className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 font-mono text-xs text-zinc-100 outline-none placeholder:text-zinc-600 focus:border-emerald-400"
                        placeholder="KEY"
                      />
                    )}
                    <input
                      aria-label={row.isExisting ? `New value for ${row.key}` : "Environment variable value"}
                      type="password"
                      required={!row.isExisting}
                      autoComplete="new-password"
                      value={row.value}
                      onChange={(event) => updateEnvVar(row.id, "value", event.target.value)}
                      className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 outline-none placeholder:text-zinc-600 focus:border-emerald-400"
                      placeholder={row.isExisting ? "•••••••• (leave blank to keep)" : "VALUE"}
                    />
                    <button
                      type="button"
                      onClick={() => setEnvVarRows((rows) => rows.filter((item) => item.id !== row.id))}
                      className="rounded-lg px-2 text-xs text-zinc-500 hover:bg-zinc-800 hover:text-rose-300"
                    >
                      Remove
                    </button>
                  </div>
                ))}
                {envVarError && <p role="alert" className="text-xs text-rose-300">{envVarError}</p>}
                {envVarRows.some((row) => !/^[A-Z_][A-Z0-9_]*$/.test(row.key)) && (
                  <p className="text-[11px] text-rose-300">Keys must match /^[A-Z_][A-Z0-9_]*$/.</p>
                )}
                {new Set(normalizedEnvVarKeys).size !== normalizedEnvVarKeys.length && (
                  <p className="text-[11px] text-rose-300">Environment variable keys must be unique.</p>
                )}
                <p className="text-[11px] text-zinc-600">Changes apply on the next deploy.</p>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setEnvVarRows((rows) => [...rows, {
                        id: envVarCounter,
                        key: "",
                        value: "",
                        isExisting: false,
                      }]);
                      setEnvVarCounter((counter) => counter + 1);
                    }}
                    className="text-xs font-medium text-emerald-300 hover:text-emerald-200"
                  >
                    + Add Variable
                  </button>
                  <div className="flex gap-2">
                    <button type="button" onClick={cancelEnvVarEdit} className="rounded-md border border-zinc-700 px-2.5 py-1.5 text-xs text-zinc-400 hover:bg-zinc-800">
                      Cancel
                    </button>
                    <button type="submit" disabled={savingEnvVars || invalidEnvVars} className="rounded-md bg-emerald-400 px-2.5 py-1.5 text-xs font-semibold text-zinc-950 disabled:cursor-not-allowed disabled:opacity-50">
                      {savingEnvVars ? "Saving…" : "Save vars"}
                    </button>
                  </div>
                </div>
              </form>
            ) : project.envVars.length > 0 ? (
              <ul className="mt-3 space-y-2">
                {project.envVars.map((variable) => (
                  <li key={variable.id} className="flex items-center justify-between gap-3 text-xs">
                    <span className="font-mono text-zinc-300">{variable.key}</span>
                    <span className="text-zinc-600">{formatDate(variable.createdAt)}</span>
                  </li>
                ))}
              </ul>
            ) : <p className="mt-3 text-xs text-zinc-600">No environment variables configured.</p>}
            {!editingEnvVars && <p className="mt-2 text-[11px] text-zinc-600">Changes apply on the next deploy.</p>}
          </div>
          <div className="mt-6 border-t border-zinc-800 pt-4">
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-xs font-semibold text-zinc-300">Linked Databases</h3>
              {!editingDatabaseLinks && (
                <button type="button" onClick={() => void editDatabaseLinks()} className="text-xs text-emerald-300 hover:text-emerald-200">
                  Edit links
                </button>
              )}
            </div>
            {editingDatabaseLinks ? (
              <form onSubmit={saveDatabaseLinks} className="mt-3 space-y-2">
                {databaseLinkRows.map((link) => (
                  <div key={link.id} className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)_auto]">
                    <select
                      aria-label="Linked database"
                      required
                      value={link.databaseId}
                      onChange={(event) => updateDatabaseLink(link.id, "databaseId", event.target.value)}
                      className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 outline-none focus:border-emerald-400"
                    >
                      <option value="">Select a PostgreSQL database</option>
                      {databaseOptions.filter((database) => database.nodeId === project.node.id).map((database) => (
                        <option
                          key={database.id}
                          value={database.id}
                          disabled={databaseLinkRows.some((other) => other.id !== link.id && other.databaseId === database.id)}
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
                      className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 font-mono text-xs text-zinc-100 outline-none focus:border-emerald-400"
                      placeholder="DATABASE_URL"
                    />
                    <button
                      type="button"
                      onClick={() => setDatabaseLinkRows((rows) => rows.filter((row) => row.id !== link.id))}
                      className="rounded-lg px-2 text-xs text-zinc-500 hover:bg-zinc-800 hover:text-rose-300"
                    >
                      Remove
                    </button>
                  </div>
                ))}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setDatabaseLinkRows((rows) => [...rows, {
                        id: databaseLinkCounter,
                        databaseId: "",
                        envKey: "DATABASE_URL",
                      }]);
                      setDatabaseLinkCounter((counter) => counter + 1);
                    }}
                    className="text-xs font-medium text-emerald-300 hover:text-emerald-200"
                  >
                    + Link Database
                  </button>
                  <div className="flex gap-2">
                    <button type="button" onClick={() => setEditingDatabaseLinks(false)} className="rounded-md border border-zinc-700 px-2.5 py-1.5 text-xs text-zinc-400 hover:bg-zinc-800">
                      Cancel
                    </button>
                    <button type="submit" disabled={savingDatabaseLinks || invalidDatabaseLinks} className="rounded-md bg-emerald-400 px-2.5 py-1.5 text-xs font-semibold text-zinc-950 disabled:cursor-not-allowed disabled:opacity-50">
                      {savingDatabaseLinks ? "Saving…" : "Save links"}
                    </button>
                  </div>
                </div>
                {databaseLinkRows.some((link) => !/^[A-Z_][A-Z0-9_]*$/.test(link.envKey)) && (
                  <p className="text-[11px] text-rose-300">Use unique uppercase names matching /^[A-Z_][A-Z0-9_]*$/.</p>
                )}
              </form>
            ) : project.databaseLinks.length > 0 ? (
              <>
                <ul className="mt-3 flex flex-wrap gap-2">
                  {project.databaseLinks.map((link) => (
                    <li key={link.id} className="rounded-full border border-emerald-400/15 bg-emerald-400/5 px-2.5 py-1 font-mono text-[10px] text-emerald-200">
                      {link.envKey} <span className="text-zinc-500">→</span> {link.database.name}
                    </li>
                  ))}
                </ul>
                <p className="mt-2 text-[10px] leading-5 text-zinc-600">
                  Internal Docker DNS on olivia-net-{project.id} is wired automatically on deploy.
                </p>
              </>
            ) : (
              <p className="mt-3 text-xs text-zinc-600">No managed databases linked.</p>
            )}
          </div>
        </section>
      </div>

      <ServiceLinksPanel
        projectId={project.id}
        workspaceId={project.workspaceId}
      />

      <section className="mt-6 overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900/45">
        <div className="flex items-center justify-between border-b border-zinc-800 px-5 py-4">
          <div>
            <h2 className="text-sm font-semibold">Deployment history</h2>
            <p className="mt-1 text-xs text-zinc-500">Select a deployment to replay its build logs.</p>
          </div>
          <span className="font-mono text-xs text-zinc-600">{project.deployments.length} total</span>
        </div>
        {project.deployments.length === 0 ? (
          <p className="px-5 py-8 text-sm text-zinc-500">No deployments yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-xs">
              <thead className="text-[10px] uppercase tracking-wider text-zinc-600">
                <tr><th className="px-5 py-3 font-medium">Status</th><th className="px-5 py-3 font-medium">Started</th><th className="px-5 py-3 font-medium">Finished</th><th className="px-5 py-3 font-medium">Error</th></tr>
              </thead>
              <tbody>
                {project.deployments.map((deployment) => (
                  <tr
                    key={deployment.id}
                    onClick={() => selectDeployment(deployment.id)}
                    className={`cursor-pointer border-t border-zinc-800/70 transition hover:bg-zinc-800/40 ${deployment.id === selectedDeploymentId ? "bg-emerald-400/[0.04]" : ""}`}
                  >
                    <td className="px-5 py-3"><StatusBadge status={deployment.status} /></td>
                    <td className="px-5 py-3 text-zinc-400">{formatDateTime(deployment.startedAt)}</td>
                    <td className="px-5 py-3 text-zinc-500">{deployment.finishedAt ? formatDateTime(deployment.finishedAt) : "—"}</td>
                    <td className="max-w-xs truncate px-5 py-3 text-rose-300/80" title={deployment.errorMsg ?? ""}>{deployment.errorMsg ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {deleteOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <section role="dialog" aria-modal="true" aria-labelledby="delete-title" className="w-full max-w-md rounded-2xl border border-zinc-700 bg-zinc-900 p-6 shadow-2xl">
            <h2 id="delete-title" className="text-lg font-semibold">Delete {project.name}?</h2>
            <p className="mt-2 text-sm leading-6 text-zinc-400">This permanently removes the project, deployment history, and encrypted environment variables.</p>
            {actionError && <p role="alert" className="mt-4 rounded-lg border border-rose-400/20 bg-rose-400/5 px-3 py-2 text-xs text-rose-200">{actionError}</p>}
            <label className="mt-5 flex cursor-pointer items-start gap-3 rounded-lg border border-zinc-800 p-3 text-xs text-zinc-300">
              <input type="checkbox" checked={forceDelete} onChange={(event) => setForceDelete(event.target.checked)} className="mt-0.5 accent-rose-400" />
              Force delete if the container cannot be reached
            </label>
            <div className="mt-6 flex justify-end gap-2">
              <button type="button" onClick={() => setDeleteOpen(false)} className="rounded-lg border border-zinc-700 px-4 py-2.5 text-sm text-zinc-300 hover:bg-zinc-800">Cancel</button>
              <button type="button" disabled={!!actionPending} onClick={() => void deleteProject()} className="rounded-lg bg-rose-500 px-4 py-2.5 text-sm font-semibold text-white hover:bg-rose-400 disabled:opacity-50">{actionPending === "delete" ? "Deleting…" : "Delete project"}</button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
