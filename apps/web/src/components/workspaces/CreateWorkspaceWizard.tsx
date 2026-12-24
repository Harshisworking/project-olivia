"use client";

import { useEffect, useState, type FormEvent, type MouseEvent } from "react";
import { useRouter } from "next/navigation";
import {
  CreateDatabaseRequestSchema,
  CreateServiceLinkSchema,
  CreateWorkspaceSchema,
  ProjectDatabaseLinksSchema,
} from "@olivia/shared";

type NodeOption = { id: string; name: string; status: string };
type QueuedDatabase = { tempId: string; name: string; dbName: string };
type QueuedService = {
  tempId: string;
  name: string;
  dnsName: string;
  repoUrl: string;
  branch: string;
  subpath: string;
  subdomain: string;
  containerPort: string;
  databaseTempId: string;
  envKey: string;
  envVars: Array<{ key: string; value: string }>;
};
type ServiceEnvDraft = {
  id: string;
  key: string;
  value: string;
  keyTouched: boolean;
  valueTouched: boolean;
};
type QueuedServiceLink = {
  tempId: string;
  sourceServiceTempId: string;
  targetServiceTempId: string;
  envKey: string;
};
type QueuedDbLink = {
  tempId: string;
  serviceTempId: string;
  databaseTempId: string;
  envKey: string;
};
type ProgressStatus = "pending" | "running" | "done" | "error";
type LaunchResult = { workspace?: { id: string; nodeId: string }; error?: string };
type CreatedResult = {
  database?: { id: string };
  project?: { id: string };
  deployment?: { id: string };
  error?: string;
};
type ProjectDeploymentsResult = {
  deployments?: Array<{ id: string; status: string }>;
  error?: string;
};

const inputClass =
  "mt-1.5 w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2.5 text-sm text-zinc-100 outline-none placeholder:text-zinc-600 focus:border-emerald-400 focus:ring-1 focus:ring-emerald-400/30";
const steps = ["1. Basics", "2. Databases", "3. Services", "4. Links", "5. Launch"];

function getErrorMessage(result: { error?: string } | null, fallback: string) {
  return typeof result?.error === "string" ? result.error : fallback;
}

export default function CreateWorkspaceWizard({
  nodes,
  onClose,
  onComplete,
}: {
  nodes: NodeOption[];
  onClose: () => void;
  onComplete: (workspaceId: string) => void;
}) {
  const router = useRouter();
  const [step, setStep] = useState(1);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [nodeId, setNodeId] = useState(
    () => nodes.find((node) => node.status === "ONLINE")?.id ?? "",
  );
  const [requiresDatabase, setRequiresDatabase] = useState(true);
  const [databaseName, setDatabaseName] = useState("");
  const [databaseDbName, setDatabaseDbName] = useState("");
  const [queuedDatabases, setQueuedDatabases] = useState<QueuedDatabase[]>([]);
  const [serviceName, setServiceName] = useState("");
  const [serviceDnsName, setServiceDnsName] = useState("");
  const [repoUrl, setRepoUrl] = useState("");
  const [branch, setBranch] = useState("main");
  const [subpath, setSubpath] = useState("");
  const [subdomain, setSubdomain] = useState("");
  const [containerPort, setContainerPort] = useState("3000");
  const [serviceDatabaseTempId, setServiceDatabaseTempId] = useState("");
  const [serviceEnvKey, setServiceEnvKey] = useState("DATABASE_URL");
  const [serviceEnvDrafts, setServiceEnvDrafts] = useState<ServiceEnvDraft[]>([]);
  const [serviceEnvSubmitted, setServiceEnvSubmitted] = useState(false);
  const [queuedServices, setQueuedServices] = useState<QueuedService[]>([]);
  const [linkSourceServiceTempId, setLinkSourceServiceTempId] = useState("");
  const [linkTargetServiceTempId, setLinkTargetServiceTempId] = useState("");
  const [linkEnvKey, setLinkEnvKey] = useState("");
  const [linkEnvKeyTouched, setLinkEnvKeyTouched] = useState(false);
  const [linkFormSubmitted, setLinkFormSubmitted] = useState(false);
  const [linkFormError, setLinkFormError] = useState("");
  const [queuedServiceLinks, setQueuedServiceLinks] = useState<QueuedServiceLink[]>([]);
  const [dbLinkServiceTempId, setDbLinkServiceTempId] = useState("");
  const [dbLinkDatabaseTempId, setDbLinkDatabaseTempId] = useState("");
  const [dbLinkEnvKey, setDbLinkEnvKey] = useState("DATABASE_URL");
  const [dbLinkEnvKeyTouched, setDbLinkEnvKeyTouched] = useState(false);
  const [dbLinkFormSubmitted, setDbLinkFormSubmitted] = useState(false);
  const [dbLinkFormError, setDbLinkFormError] = useState("");
  const [queuedDbLinks, setQueuedDbLinks] = useState<QueuedDbLink[]>([]);
  const [formError, setFormError] = useState("");
  const [fieldTouched, setFieldTouched] = useState(false);
  const [provisioning, setProvisioning] = useState(false);
  const [launchError, setLaunchError] = useState("");
  const [realWorkspaceId, setRealWorkspaceId] = useState("");
  const [realNodeId, setRealNodeId] = useState("");
  const [realDatabaseIds, setRealDatabaseIds] = useState<Record<string, string>>({});
  const [realProjectIds, setRealProjectIds] = useState<Record<string, string>>({});
  const [initialDeploymentIds, setInitialDeploymentIds] = useState<Record<string, string>>({});
  const [progress, setProgress] = useState<Record<string, ProgressStatus>>({});

  useEffect(() => {
    if (provisioning) return;
    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, [onClose, provisioning]);

  function closeOnBackdrop(event: MouseEvent<HTMLDivElement>) {
    if (event.target === event.currentTarget && !provisioning) onClose();
  }

  function nextFromBasics(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFieldTouched(true);
    setFormError("");
    const parsed = CreateWorkspaceSchema.safeParse({
      name,
      nodeId,
      ...(description.trim() ? { description: description.trim() } : {}),
    });
    if (!parsed.success) {
      setFormError(parsed.error.issues[0]?.message ?? "Check the workspace details.");
      return;
    }
    setStep(requiresDatabase ? 2 : 3);
  }

  function addDatabase(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFieldTouched(true);
    const parsed = CreateDatabaseRequestSchema.safeParse({
      name: databaseName.trim(),
      engine: "POSTGRES",
      nodeId,
      ...(databaseDbName.trim() ? { dbName: databaseDbName.trim() } : {}),
    });
    if (!parsed.success) {
      setFormError(parsed.error.issues[0]?.message ?? "Check the database details.");
      return;
    }
    setFormError("");
    setQueuedDatabases((current) => [...current, {
      tempId: `database-${Date.now()}-${current.length}`,
      name: parsed.data.name,
      dbName: parsed.data.dbName ?? "",
    }]);
    setDatabaseName("");
    setDatabaseDbName("");
    setFieldTouched(false);
  }

  function addService(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFieldTouched(true);
    setServiceEnvSubmitted(true);
    if (!serviceName.trim() || !subdomain.trim()) {
      setFormError("Project name and subdomain are required.");
      return;
    }
    const normalizedDns = serviceDnsName.trim().toLowerCase();
    if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(normalizedDns)) {
      setFormError("Internal DNS name must use lowercase letters, numbers, and hyphens.");
      return;
    }
    if (queuedServices.some((service) => service.dnsName === normalizedDns)) {
      setFormError("Each service must have a unique internal DNS name.");
      return;
    }
    if (serviceDatabaseTempId && !/^[A-Z_][A-Z0-9_]*$/.test(serviceEnvKey.trim().toUpperCase())) {
      setFormError("Environment key must use uppercase letters, numbers, and underscores.");
      return;
    }
    const invalidEnvRow = serviceEnvDrafts.some((row) =>
      !/^[A-Z_][A-Z0-9_]*$/.test(row.key.trim().toUpperCase()) || !row.value.trim()
    );
    const duplicateEnvKey = new Set(serviceEnvDrafts.map((row) => row.key.trim().toUpperCase())).size !== serviceEnvDrafts.length;
    if (invalidEnvRow || duplicateEnvKey) {
      setFormError(invalidEnvRow
        ? "Environment variable keys must be valid and values cannot be blank."
        : "Environment variable keys must be unique.");
      return;
    }
    if (repoUrl.trim() === "" || subdomain.trim() === "") {
      setFormError("Repository URL and subdomain are required.");
      return;
    }

    setQueuedServices((current) => [...current, {
      tempId: `service-${Date.now()}-${current.length}`,
      name: serviceName.trim(),
      dnsName: normalizedDns,
      repoUrl: repoUrl.trim(),
      branch: branch.trim() || "main",
      subpath: subpath.trim(),
      subdomain: subdomain.trim(),
      containerPort,
      databaseTempId: serviceDatabaseTempId,
      envKey: serviceDatabaseTempId ? serviceEnvKey.trim().toUpperCase() : "",
      envVars: serviceEnvDrafts.map(({ key, value }) => ({
        key: key.trim().toUpperCase(),
        value,
      })),
    }]);
    setServiceName("");
    setServiceDnsName("");
    setRepoUrl("");
    setBranch("main");
    setSubpath("");
    setSubdomain("");
    setContainerPort("3000");
    setServiceDatabaseTempId("");
    setServiceEnvKey("DATABASE_URL");
    setServiceEnvDrafts([]);
    setServiceEnvSubmitted(false);
    setFormError("");
    setFieldTouched(false);
  }

  function addServiceEnvDraft() {
    setServiceEnvDrafts((rows) => [...rows, {
      id: `env-${Date.now()}-${rows.length}`,
      key: "",
      value: "",
      keyTouched: false,
      valueTouched: false,
    }]);
  }

  function updateServiceEnvDraft(id: string, field: "key" | "value", value: string) {
    setServiceEnvDrafts((rows) => rows.map((row) => row.id === id
      ? { ...row, [field]: field === "key" ? value.toUpperCase() : value }
      : row));
  }

  function markServiceEnvTouched(id: string, field: "key" | "value") {
    setServiceEnvDrafts((rows) => rows.map((row) => row.id === id
      ? { ...row, [field === "key" ? "keyTouched" : "valueTouched"]: true }
      : row));
  }

  function addServiceLink(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLinkFormSubmitted(true);
    setLinkFormError("");
    const parsed = CreateServiceLinkSchema.safeParse({
      targetProjectId: linkTargetServiceTempId,
      envKey: linkEnvKey.trim().toUpperCase(),
      protocol: "http",
    });
    if (!linkSourceServiceTempId || !linkTargetServiceTempId || !parsed.success) {
      setLinkFormError(parsed.success
        ? "Choose both a source and target service."
        : parsed.error.issues[0]?.message ?? "Check the environment key.");
      return;
    }
    const duplicateKey = queuedServiceLinks.some((link) =>
      link.sourceServiceTempId === linkSourceServiceTempId &&
      link.envKey === parsed.data.envKey
    );
    if (duplicateKey) {
      setLinkFormError("Environment keys must be unique for each source service.");
      return;
    }

    setQueuedServiceLinks((links) => [...links, {
      tempId: `service-link-${Date.now()}-${links.length}`,
      sourceServiceTempId: linkSourceServiceTempId,
      targetServiceTempId: linkTargetServiceTempId,
      envKey: parsed.data.envKey,
    }]);
    setLinkEnvKey("");
    setLinkEnvKeyTouched(false);
    setLinkFormSubmitted(false);
    setLinkFormError("");
    setFormError("");
  }

  function addDatabaseLink(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setDbLinkFormSubmitted(true);
    setDbLinkFormError("");

    const normalizedEnvKey = dbLinkEnvKey.trim().toUpperCase();
    if (!dbLinkServiceTempId || !dbLinkDatabaseTempId) {
      setDbLinkFormError("Choose both a service and a database.");
      return;
    }
    if (!/^[A-Z_][A-Z0-9_]*$/.test(normalizedEnvKey)) {
      setDbLinkFormError("Environment key must use uppercase letters, numbers, and underscores.");
      return;
    }
    if (queuedDbLinks.some((link) =>
      link.serviceTempId === dbLinkServiceTempId &&
      link.databaseTempId === dbLinkDatabaseTempId &&
      link.envKey === normalizedEnvKey
    )) {
      setDbLinkFormError("This database link is already queued.");
      return;
    }

    setQueuedDbLinks((links) => [...links, {
      tempId: `database-link-${Date.now()}-${links.length}`,
      serviceTempId: dbLinkServiceTempId,
      databaseTempId: dbLinkDatabaseTempId,
      envKey: normalizedEnvKey,
    }]);
    setDbLinkEnvKey("DATABASE_URL");
    setDbLinkEnvKeyTouched(false);
    setDbLinkFormSubmitted(false);
    setDbLinkFormError("");
  }

  function setStepStatus(key: string, status: ProgressStatus) {
    setProgress((current) => ({ ...current, [key]: status }));
  }

  async function postJson<T extends { error?: string }>(url: string, body: unknown, fallback: string): Promise<T> {
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const result = await response.json().catch(() => null) as T | null;
    if (!response.ok || !result) {
      throw new Error(getErrorMessage(result, `${fallback} (HTTP ${response.status}).`));
    }
    return result;
  }

  async function getLatestDeployment(projectId: string) {
    const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}`, { cache: "no-store" });
    const result = await response.json().catch(() => null) as ProjectDeploymentsResult | null;
    if (!response.ok || !result) {
      throw new Error(getErrorMessage(result, "Could not check the current deployment status."));
    }
    return result.deployments?.[0] ?? null;
  }

  async function waitForDeploymentToFinish(projectId: string, baselineDeploymentId: string) {
    for (let attempt = 0; attempt < 60; attempt += 1) {
      const latestDeployment = await getLatestDeployment(projectId);
      if (
        baselineDeploymentId &&
        latestDeployment &&
        latestDeployment.id !== baselineDeploymentId &&
        !["FAILED", "CANCELED", "CANCELLED"].includes(latestDeployment.status)
      ) {
        return latestDeployment;
      }
      if (!latestDeployment || !["QUEUED", "BUILDING", "DEPLOYING"].includes(latestDeployment.status)) {
        return latestDeployment;
      }
      await new Promise((resolve) => window.setTimeout(resolve, 2000));
    }
    throw new Error("The initial deployment is still running. Retry after it finishes.");
  }

  async function launchWorkspace() {
    setProvisioning(true);
    setLaunchError("");
    let activeWorkspaceId = realWorkspaceId;
    let activeNodeId = realNodeId || nodeId;
    const databaseIds = { ...realDatabaseIds };
    const projectIds = { ...realProjectIds };
    const initialDeployments = { ...initialDeploymentIds };
    try {
      if (!activeWorkspaceId) {
        setStepStatus("workspace", "running");
        const workspaceBody = CreateWorkspaceSchema.parse({
          name,
          nodeId,
          ...(description.trim() ? { description: description.trim() } : {}),
        });
        const result = await postJson<LaunchResult>("/api/workspaces", workspaceBody, "Could not create workspace");
        if (!result.workspace?.id || !result.workspace.nodeId) {
          throw new Error("Workspace response did not include its ID and server node.");
        }
        activeWorkspaceId = result.workspace.id;
        activeNodeId = result.workspace.nodeId;
        setRealWorkspaceId(activeWorkspaceId);
        setRealNodeId(activeNodeId);
        setStepStatus("workspace", "done");
      } else {
        setStepStatus("workspace", "done");
      }

      for (const database of queuedDatabases) {
        const progressKey = `database:${database.tempId}`;
        if (databaseIds[database.tempId]) {
          setStepStatus(progressKey, "done");
          continue;
        }
        setStepStatus(progressKey, "running");
        const databaseBody = CreateDatabaseRequestSchema.parse({
          name: database.name,
          engine: "POSTGRES",
          nodeId: activeNodeId,
          workspaceId: activeWorkspaceId,
          ...(database.dbName ? { dbName: database.dbName } : {}),
        });
        const result = await postJson<CreatedResult>("/api/databases", databaseBody, `Could not create database "${database.name}"`);
        if (!result.database?.id) throw new Error(`Database "${database.name}" response did not include an ID.`);
        databaseIds[database.tempId] = result.database.id;
        setRealDatabaseIds({ ...databaseIds });
        setStepStatus(progressKey, "done");
      }

      for (const service of queuedServices) {
        const projectProgressKey = `service:${service.tempId}`;
        const existingProjectId = projectIds[service.tempId];
        if (existingProjectId) {
          setStepStatus(projectProgressKey, "done");
          continue;
        }

        setStepStatus(projectProgressKey, "running");
        const projectBody = {
          name: service.name,
          dnsName: service.dnsName,
          repoUrl: service.repoUrl,
          branch: service.branch,
          ...(service.subpath ? { subpath: service.subpath } : {}),
          subdomain: service.subdomain,
          containerPort: Number(service.containerPort),
          nodeId: activeNodeId,
          workspaceId: activeWorkspaceId,
          envVars: {},
          databaseLinks: [],
        };
        const result = await postJson<CreatedResult>("/api/projects", projectBody, `Could not create service "${service.name}"`);
        if (!result.project?.id) throw new Error(`Service "${service.name}" response did not include an ID.`);
        projectIds[service.tempId] = result.project.id;
        setRealProjectIds({ ...projectIds });
        if (result.deployment?.id) {
          initialDeployments[service.tempId] = result.deployment.id;
          setInitialDeploymentIds({ ...initialDeployments });
        }
        setStepStatus(projectProgressKey, "done");
      }

      for (const service of queuedServices) {
        if (service.envVars.length === 0) continue;
        const projectId = projectIds[service.tempId];
        const envProgressKey = `env-vars:${service.tempId}`;
        if (progress[envProgressKey] === "done") continue;
        if (!projectId) throw new Error(`Could not resolve the project for "${service.name}".`);
        setStepStatus(envProgressKey, "running");
        const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ envVars: service.envVars }),
        });
        const result = await response.json().catch(() => null) as { error?: string } | null;
        if (!response.ok) {
          throw new Error(getErrorMessage(result, `Could not save environment variables for "${service.name}".`));
        }
        setStepStatus(envProgressKey, "done");
      }

      const databaseLinksByProject = new Map<string, Array<{ databaseId: string; envKey: string }>>();
      const databaseLinkProgressKeysByProject = new Map<string, string[]>();

      for (const service of queuedServices) {
        if (!service.databaseTempId) continue;
        const projectId = projectIds[service.tempId];
        const databaseId = databaseIds[service.databaseTempId];
        if (!projectId || !databaseId) throw new Error(`Could not resolve project or database for "${service.name}".`);
        const projectLinks = databaseLinksByProject.get(projectId) ?? [];
        if (!projectLinks.some((link) => link.databaseId === databaseId && link.envKey === service.envKey)) {
          projectLinks.push({ databaseId, envKey: service.envKey });
        }
        databaseLinksByProject.set(projectId, projectLinks);
        const progressKeys = databaseLinkProgressKeysByProject.get(projectId) ?? [];
        progressKeys.push(`database-link:${service.tempId}`);
        databaseLinkProgressKeysByProject.set(projectId, progressKeys);
      }

      for (const link of queuedDbLinks) {
        const projectId = projectIds[link.serviceTempId];
        const databaseId = databaseIds[link.databaseTempId];
        if (!projectId || !databaseId) throw new Error("Could not resolve a project or database for a database link.");
        const projectLinks = databaseLinksByProject.get(projectId) ?? [];
        if (!projectLinks.some((item) => item.databaseId === databaseId && item.envKey === link.envKey)) {
          projectLinks.push({ databaseId, envKey: link.envKey });
        }
        databaseLinksByProject.set(projectId, projectLinks);
        const progressKeys = databaseLinkProgressKeysByProject.get(projectId) ?? [];
        progressKeys.push(`database-link:${link.tempId}`);
        databaseLinkProgressKeysByProject.set(projectId, progressKeys);
      }

      for (const [projectId, projectLinks] of databaseLinksByProject.entries()) {
        const progressKeys = databaseLinkProgressKeysByProject.get(projectId) ?? [];
        if (progressKeys.length > 0 && progressKeys.every((key) => progress[key] === "done")) continue;
        for (const key of progressKeys) setStepStatus(key, "running");
        const linkPayload = ProjectDatabaseLinksSchema.parse(projectLinks);
        const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ databaseLinks: linkPayload }),
        });
        const result = await response.json().catch(() => null) as { error?: string } | null;
        if (!response.ok) {
          throw new Error(getErrorMessage(result, "Could not attach a database to a service."));
        }
        for (const key of progressKeys) setStepStatus(key, "done");
      }

      for (const link of queuedServiceLinks) {
        const linkProgressKey = `service-link:${link.tempId}`;
        if (progress[linkProgressKey] === "done") continue;
        const sourceProjectId = projectIds[link.sourceServiceTempId];
        const targetProjectId = projectIds[link.targetServiceTempId];
        if (!sourceProjectId || !targetProjectId) {
          throw new Error("Could not resolve a source or target project for an inter-service link.");
        }
        setStepStatus(linkProgressKey, "running");
        const endpoint = `/api/workspaces/${encodeURIComponent(sourceProjectId)}/links`;
        const existingResponse = await fetch(endpoint, { cache: "no-store" });
        if (!existingResponse.ok) {
          const existingResult = await existingResponse.json().catch(() => null) as { error?: string } | null;
          throw new Error(getErrorMessage(existingResult, "Could not check existing inter-service links."));
        }
        const existingResult = await existingResponse.json() as { links?: Array<{ envKey: string; targetProjectId: string }> };
        const alreadyCreated = existingResult.links?.some((existing) =>
          existing.envKey === link.envKey && existing.targetProjectId === targetProjectId
        );
        if (!alreadyCreated) {
          const payload = CreateServiceLinkSchema.parse({
            targetProjectId,
            envKey: link.envKey,
            protocol: "http",
          });
          await postJson<{ link?: { id: string }; error?: string }>(
            endpoint,
            payload,
            `Could not link ${link.sourceServiceTempId} to ${link.targetServiceTempId}`,
          );
        }
        setStepStatus(linkProgressKey, "done");
      }

      const servicesNeedingDeploy = queuedServices.filter((service) =>
        service.envVars.length > 0 ||
        Boolean(service.databaseTempId) ||
        queuedDbLinks.some((link) => link.serviceTempId === service.tempId) ||
        queuedServiceLinks.some((link) => link.sourceServiceTempId === service.tempId)
      );
      for (const service of servicesNeedingDeploy) {
        const deployProgressKey = `deploy:${service.tempId}`;
        if (progress[deployProgressKey] === "done") continue;
        const projectId = projectIds[service.tempId];
        if (!projectId) throw new Error(`Could not resolve the project for "${service.name}".`);
        setStepStatus(deployProgressKey, "running");

        const baselineDeploymentId = initialDeployments[service.tempId] ?? "";
        let latestDeployment = await getLatestDeployment(projectId);
        if (
          baselineDeploymentId &&
          latestDeployment &&
          latestDeployment.id !== baselineDeploymentId &&
          !["FAILED", "CANCELED", "CANCELLED"].includes(latestDeployment.status)
        ) {
          setStepStatus(deployProgressKey, "done");
          continue;
        }
        if (latestDeployment && ["QUEUED", "BUILDING", "DEPLOYING"].includes(latestDeployment.status)) {
          latestDeployment = await waitForDeploymentToFinish(projectId, baselineDeploymentId);
          if (
            baselineDeploymentId &&
            latestDeployment &&
            latestDeployment.id !== baselineDeploymentId &&
            !["FAILED", "CANCELED", "CANCELLED"].includes(latestDeployment.status)
          ) {
            setStepStatus(deployProgressKey, "done");
            continue;
          }
        }

        let deployed = false;
        for (let attempt = 0; attempt < 3 && !deployed; attempt += 1) {
          const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/deploy`, { method: "POST" });
          const result = await response.json().catch(() => null) as { error?: string } | null;
          if (response.ok) {
            deployed = true;
            break;
          }
          if (response.status !== 409) {
            throw new Error(getErrorMessage(result, `Could not deploy service "${service.name}".`));
          }

          latestDeployment = await waitForDeploymentToFinish(projectId, baselineDeploymentId);
          if (
            baselineDeploymentId &&
            latestDeployment &&
            latestDeployment.id !== baselineDeploymentId &&
            !["FAILED", "CANCELED", "CANCELLED"].includes(latestDeployment.status)
          ) {
            deployed = true;
          }
        }
        if (!deployed) {
          throw new Error(`Could not start a deployment for "${service.name}" because another deployment is in progress.`);
        }
        setStepStatus(deployProgressKey, "done");
      }

      onComplete(activeWorkspaceId);
      router.push(`/workspaces/${encodeURIComponent(activeWorkspaceId)}`);
    } catch (launchFailure) {
      const message = launchFailure instanceof Error ? launchFailure.message : "Workspace launch failed.";
      setLaunchError(message);
      setProgress((current) => {
        const runningKey = Object.keys(current).find((key) => current[key] === "running");
        return runningKey ? { ...current, [runningKey]: "error" } : current;
      });
    } finally {
      setProvisioning(false);
    }
  }

  function progressRows() {
    return [
      { key: "workspace", label: "Create workspace" },
      ...queuedDatabases.map((database) => ({
        key: `database:${database.tempId}`,
        label: `Create database: ${database.name}`,
      })),
      ...queuedServices.map((service) => ({
        key: `service:${service.tempId}`,
        label: `Create service: ${service.name}`,
      })),
      ...queuedServices.flatMap((service) => [
        ...(service.envVars.length > 0 ? [{ key: `env-vars:${service.tempId}`, label: `Save environment variables: ${service.name}` }] : []),
      ]),
      ...queuedServices
        .filter((service) => Boolean(service.databaseTempId))
        .map((service) => ({
          key: `database-link:${service.tempId}`,
          label: `Link ${service.name} → ${queuedDatabases.find((database) => database.tempId === service.databaseTempId)?.name ?? "database"} (${service.envKey})`,
        })),
      ...queuedDbLinks.map((link) => ({
        key: `database-link:${link.tempId}`,
        label: `Link ${queuedServices.find((service) => service.tempId === link.serviceTempId)?.name ?? "service"} → ${queuedDatabases.find((database) => database.tempId === link.databaseTempId)?.name ?? "database"} (${link.envKey})`,
      })),
      ...queuedServiceLinks.map((link) => ({
        key: `service-link:${link.tempId}`,
        label: `Link ${queuedServices.find((service) => service.tempId === link.sourceServiceTempId)?.name ?? "service"} to ${queuedServices.find((service) => service.tempId === link.targetServiceTempId)?.name ?? "service"}`,
      })),
      ...queuedServices
        .filter((service) =>
          service.envVars.length > 0 ||
          Boolean(service.databaseTempId) ||
          queuedDbLinks.some((link) => link.serviceTempId === service.tempId) ||
          queuedServiceLinks.some((link) => link.sourceServiceTempId === service.tempId)
        )
        .map((service) => ({
          key: `deploy:${service.tempId}`,
          label: `Deploy ${service.name}`,
        })),
    ];
  }

  function statusIcon(status: ProgressStatus | undefined) {
    if (status === "done") return <span aria-label="Done" className="text-emerald-300">✓</span>;
    if (status === "running") return <span aria-label="In progress" className="inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-emerald-300/30 border-t-emerald-300" />;
    if (status === "error") return <span aria-label="Error" className="text-rose-300">!</span>;
    return <span aria-label="Pending" className="text-zinc-600">○</span>;
  }

  const serviceSummary = (service: QueuedService) => {
    const linkedDatabase = queuedDatabases.find((database) => database.tempId === service.databaseTempId);
    return `${service.name} (${service.dnsName}:${service.containerPort})${linkedDatabase ? ` → ${linkedDatabase.name} (${service.envKey})` : ""}`;
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-zinc-950/90 p-3 backdrop-blur-sm sm:items-center sm:p-5"
      onMouseDown={closeOnBackdrop}
    >
      <section role="dialog" aria-modal="true" aria-labelledby="create-workspace-wizard-title" className="my-3 w-full max-w-3xl overflow-hidden rounded-2xl border border-zinc-700 bg-zinc-900 shadow-2xl">
        <div className="border-b border-zinc-800 px-5 py-4 sm:px-7">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-emerald-300">Workspace setup</p>
              <h2 id="create-workspace-wizard-title" className="mt-1 text-lg font-semibold">Create Workspace Wizard</h2>
            </div>
            <button type="button" disabled={provisioning} onClick={onClose} aria-label="Close dialog" className="rounded-md px-2 py-1 text-zinc-500 hover:bg-zinc-800 hover:text-white disabled:opacity-40">✕</button>
          </div>
          <ol className="mt-5 grid grid-cols-5 gap-1">
            {steps.map((label, index) => {
              const stepNumber = index + 1;
              const active = stepNumber === step;
              const completed = stepNumber < step;
              return (
                <li key={label} className={`truncate border-b-2 px-1 pb-2 text-center text-[10px] sm:text-xs ${active ? "border-emerald-400 font-semibold text-emerald-200" : completed ? "border-emerald-400/40 text-emerald-300/70" : "border-zinc-800 text-zinc-600"}`}>
                  {label}
                </li>
              );
            })}
          </ol>
        </div>

        <div className="max-h-[min(72vh,720px)] overflow-y-auto p-5 sm:p-7">
          {formError && step === 1 && <p role="alert" className="mb-4 rounded-lg border border-rose-400/20 bg-rose-400/5 px-3 py-2 text-sm text-rose-200">{formError}</p>}

          {step === 1 && (
            <form onSubmit={nextFromBasics} className="space-y-5">
              <div>
                <h3 className="text-base font-semibold">Workspace Basics</h3>
                <p className="mt-1 text-xs text-zinc-500">Choose a name, server, and whether this workspace needs a database.</p>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block text-xs font-medium text-zinc-300">Workspace name
                  <input required minLength={2} maxLength={50} value={name} onChange={(event) => setName(event.target.value)} className={inputClass} placeholder="Production" />
                </label>
                <label className="block text-xs font-medium text-zinc-300">Server node
                  <select required value={nodeId} onChange={(event) => setNodeId(event.target.value)} className={inputClass}>
                    <option value="">Select a node</option>
                    {nodes.filter((node) => node.status !== "OFFLINE").map((node) => <option key={node.id} value={node.id}>{node.name} · {node.status}</option>)}
                  </select>
                </label>
              </div>
              <label className="block text-xs font-medium text-zinc-300">Description <span className="text-zinc-600">(optional)</span>
                <textarea maxLength={200} value={description} onChange={(event) => setDescription(event.target.value)} className={`${inputClass} min-h-20 resize-y`} placeholder="Services and databases for production" />
              </label>
              <fieldset>
                <legend className="text-xs font-medium text-zinc-300">Do you require a database for this workspace?</legend>
                <div className="mt-2 inline-flex rounded-lg border border-zinc-700 bg-zinc-950 p-1">
                  {[true, false].map((value) => (
                    <button
                      key={String(value)}
                      type="button"
                      aria-pressed={requiresDatabase === value}
                      onClick={() => {
                        setRequiresDatabase(value);
                        if (!value) {
                          setQueuedDatabases([]);
                          setQueuedServices((current) => current.map((service) => ({
                            ...service,
                            databaseTempId: "",
                            envKey: "",
                          })));
                        }
                      }}
                      className={`rounded-md px-4 py-2 text-xs transition ${requiresDatabase === value ? "bg-emerald-400 text-zinc-950" : "text-zinc-400 hover:text-zinc-200"}`}
                    >
                      {value ? "Yes" : "No"}
                    </button>
                  ))}
                </div>
              </fieldset>
              <div className="flex justify-end border-t border-zinc-800 pt-4">
                <button type="submit" className="rounded-lg bg-emerald-400 px-4 py-2.5 text-sm font-semibold text-zinc-950 hover:bg-emerald-300">Next</button>
              </div>
            </form>
          )}

          {step === 2 && (
            <div className="space-y-5">
              <div>
                <h3 className="text-base font-semibold">Databases</h3>
                <p className="mt-1 text-xs text-zinc-500">Add one or more PostgreSQL databases to provision with the workspace.</p>
              </div>
              <form onSubmit={addDatabase} className="grid gap-3 rounded-xl border border-zinc-800 bg-zinc-950/50 p-4 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
                <label className="block text-xs font-medium text-zinc-300">Database name
                  <input required minLength={2} maxLength={40} pattern="[a-z0-9-]+" value={databaseName} onChange={(event) => setDatabaseName(event.target.value)} className={inputClass} placeholder="comicdb" />
                </label>
                <label className="block text-xs font-medium text-zinc-300">Database name <span className="text-zinc-600">(optional)</span>
                  <input maxLength={32} pattern="[A-Za-z0-9_]+" value={databaseDbName} onChange={(event) => setDatabaseDbName(event.target.value)} className={inputClass} placeholder="Defaults from instance name" />
                </label>
                <button type="submit" className="rounded-lg border border-emerald-400/20 bg-emerald-400/10 px-4 py-2.5 text-xs font-semibold text-emerald-200 hover:bg-emerald-400/15">+ Add Database</button>
              </form>
              {fieldTouched && formError && <p role="alert" className="text-xs text-rose-300">{formError}</p>}
              <div className="flex flex-wrap gap-2">
                {queuedDatabases.map((database) => (
                  <div key={database.tempId} className="flex items-center gap-3 rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2">
                    <span className="text-xs font-medium text-zinc-200">{database.name}</span>
                    <span className="rounded-full border border-cyan-300/15 bg-cyan-300/5 px-2 py-0.5 font-mono text-[10px] text-cyan-200">POSTGRES</span>
                    {database.dbName && <span className="font-mono text-[10px] text-zinc-500">{database.dbName}</span>}
                    <button
                      type="button"
                      aria-label={`Remove ${database.name}`}
                      onClick={() => {
                        setQueuedDatabases((current) => current.filter((item) => item.tempId !== database.tempId));
                        setQueuedServices((current) => current.map((service) => service.databaseTempId === database.tempId
                          ? { ...service, databaseTempId: "", envKey: "" }
                          : service));
                        setQueuedDbLinks((current) => current.filter((link) => link.databaseTempId !== database.tempId));
                      }}
                      className="text-zinc-500 hover:text-rose-300"
                    >
                      ×
                    </button>
                  </div>
                ))}
                {queuedDatabases.length === 0 && <p className="text-xs text-zinc-600">No databases queued yet.</p>}
              </div>
              <div className="flex justify-between border-t border-zinc-800 pt-4">
                <button type="button" onClick={() => { setStep(1); setFormError(""); setFieldTouched(false); }} className="rounded-lg border border-zinc-700 px-4 py-2.5 text-sm text-zinc-300 hover:bg-zinc-800">Back</button>
                <button type="button" disabled={queuedDatabases.length === 0} onClick={() => { setStep(3); setFormError(""); }} className="rounded-lg bg-emerald-400 px-4 py-2.5 text-sm font-semibold text-zinc-950 disabled:cursor-not-allowed disabled:opacity-40">Next</button>
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-5">
              <div>
                <h3 className="text-base font-semibold">Services (Projects)</h3>
                <p className="mt-1 text-xs text-zinc-500">Add services and optionally link each one to a queued database.</p>
              </div>
              <form onSubmit={addService} className="space-y-4 rounded-xl border border-zinc-800 bg-zinc-950/50 p-4">
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="block text-xs font-medium text-zinc-300">Project name
                    <input required value={serviceName} onChange={(event) => setServiceName(event.target.value)} className={inputClass} placeholder="Dummy Chat" />
                  </label>
                  <label className="block text-xs font-medium text-zinc-300">Internal DNS name
                    <input required pattern="[a-z0-9]([a-z0-9-]*[a-z0-9])?" value={serviceDnsName} onChange={(event) => setServiceDnsName(event.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""))} className={`${inputClass} font-mono`} placeholder="frontend" />
                  </label>
                </div>
                <label className="block text-xs font-medium text-zinc-300">Git repository URL
                  <input required type="url" value={repoUrl} onChange={(event) => setRepoUrl(event.target.value)} className={inputClass} placeholder="https://github.com/acme/dummychat" />
                </label>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="block text-xs font-medium text-zinc-300">Branch
                    <input required value={branch} onChange={(event) => setBranch(event.target.value)} className={inputClass} />
                  </label>
                  <label className="block text-xs font-medium text-zinc-300">Subpath <span className="text-zinc-600">(optional)</span>
                    <input value={subpath} onChange={(event) => setSubpath(event.target.value)} className={inputClass} placeholder="apps/web" />
                  </label>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="block text-xs font-medium text-zinc-300">Subdomain
                    <input required value={subdomain} onChange={(event) => setSubdomain(event.target.value)} className={inputClass} placeholder="dummychat" />
                  </label>
                  <label className="block text-xs font-medium text-zinc-300">Container port
                    <input required type="number" min="1" max="65535" value={containerPort} onChange={(event) => setContainerPort(event.target.value)} className={inputClass} />
                  </label>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="block text-xs font-medium text-zinc-300">Connect database
                    <select value={serviceDatabaseTempId} onChange={(event) => setServiceDatabaseTempId(event.target.value)} className={inputClass}>
                      <option value="">None</option>
                      {queuedDatabases.map((database) => <option key={database.tempId} value={database.tempId}>{database.name}</option>)}
                    </select>
                  </label>
                  {serviceDatabaseTempId && (
                    <label className="block text-xs font-medium text-zinc-300">Environment key
                      <input value={serviceEnvKey} onChange={(event) => setServiceEnvKey(event.target.value.toUpperCase())} className={`${inputClass} font-mono`} placeholder="DATABASE_URL" />
                    </label>
                  )}
                </div>
                <div className="border-t border-zinc-800 pt-4">
                  <div className="mb-2 flex items-center justify-between gap-3">
                    <div>
                      <h4 className="text-xs font-medium text-zinc-300">Environment variables <span className="text-zinc-600">(optional)</span></h4>
                      <p className="mt-1 text-[10px] text-zinc-600">Values are encrypted when saved.</p>
                    </div>
                    <button type="button" onClick={addServiceEnvDraft} className="text-xs font-medium text-emerald-300 hover:text-emerald-200">+ Add Env Var</button>
                  </div>
                  <div className="space-y-2">
                    {serviceEnvDrafts.map((row) => {
                      const normalizedKey = row.key.trim().toUpperCase();
                      const duplicateKey = normalizedKey.length > 0 &&
                        serviceEnvDrafts.filter((other) => other.key.trim().toUpperCase() === normalizedKey).length > 1;
                      const keyError = !normalizedKey
                        ? "Key is required."
                        : !/^[A-Z_][A-Z0-9_]*$/.test(normalizedKey)
                          ? "Use uppercase letters, numbers, and underscores."
                          : duplicateKey
                            ? "Keys must be unique."
                            : "";
                      const valueError = row.value.trim() ? "" : "Value is required.";
                      return (
                        <div key={row.id} className="grid gap-2 sm:grid-cols-[minmax(0,0.8fr)_minmax(0,1fr)_auto]">
                          <div>
                            <input
                              aria-label="Environment variable key"
                              value={row.key}
                              onChange={(event) => updateServiceEnvDraft(row.id, "key", event.target.value)}
                              onBlur={() => markServiceEnvTouched(row.id, "key")}
                              className={`${inputClass} mt-0 font-mono`}
                              placeholder="KEY"
                            />
                            {(row.keyTouched || serviceEnvSubmitted) && keyError && <p className="mt-1 text-[10px] text-rose-300">{keyError}</p>}
                          </div>
                          <div>
                            <input
                              aria-label="Environment variable value"
                              value={row.value}
                              onChange={(event) => updateServiceEnvDraft(row.id, "value", event.target.value)}
                              onBlur={() => markServiceEnvTouched(row.id, "value")}
                              className={`${inputClass} mt-0`}
                              placeholder="VALUE"
                            />
                            {(row.valueTouched || serviceEnvSubmitted) && valueError && <p className="mt-1 text-[10px] text-rose-300">{valueError}</p>}
                          </div>
                          <button
                            type="button"
                            onClick={() => setServiceEnvDrafts((rows) => rows.filter((item) => item.id !== row.id))}
                            className="rounded-lg px-2 text-xs text-zinc-500 hover:bg-zinc-800 hover:text-rose-300"
                          >
                            Remove
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
                {fieldTouched && formError && <p role="alert" className="text-xs text-rose-300">{formError}</p>}
                <div className="flex justify-end">
                  <button type="submit" className="rounded-lg border border-emerald-400/20 bg-emerald-400/10 px-4 py-2.5 text-xs font-semibold text-emerald-200 hover:bg-emerald-400/15">+ Add Service</button>
                </div>
              </form>
              <div className="space-y-2">
                {queuedServices.map((service) => (
                  <div key={service.tempId} className="flex items-center justify-between gap-3 rounded-lg border border-zinc-800 bg-zinc-950/60 px-3 py-2 text-xs">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="truncate text-zinc-300">{serviceSummary(service)}</span>
                      {service.envVars.length > 0 && <span className="shrink-0 rounded-full border border-zinc-700 bg-zinc-900 px-2 py-0.5 text-[10px] text-zinc-400">{service.envVars.length} env vars</span>}
                    </div>
                    <button
                      type="button"
                      aria-label={`Remove ${service.name}`}
                      onClick={() => {
                        setQueuedServices((current) => current.filter((item) => item.tempId !== service.tempId));
                        setQueuedServiceLinks((current) => current.filter((link) =>
                          link.sourceServiceTempId !== service.tempId && link.targetServiceTempId !== service.tempId
                        ));
                        setQueuedDbLinks((current) => current.filter((link) => link.serviceTempId !== service.tempId));
                        if (linkSourceServiceTempId === service.tempId) setLinkSourceServiceTempId("");
                        if (linkTargetServiceTempId === service.tempId) setLinkTargetServiceTempId("");
                      }}
                      className="shrink-0 text-zinc-500 hover:text-rose-300"
                    >
                      Remove
                    </button>
                  </div>
                ))}
                {queuedServices.length === 0 && <p className="text-xs text-zinc-600">No services queued yet. You can continue and add services later.</p>}
              </div>
              <div className="flex justify-between border-t border-zinc-800 pt-4">
                <button type="button" onClick={() => { setStep(requiresDatabase ? 2 : 1); setFormError(""); setFieldTouched(false); }} className="rounded-lg border border-zinc-700 px-4 py-2.5 text-sm text-zinc-300 hover:bg-zinc-800">Back</button>
                <button type="button" onClick={() => { setStep(4); setFormError(""); }} className="rounded-lg bg-emerald-400 px-4 py-2.5 text-sm font-semibold text-zinc-950 hover:bg-emerald-300">Next: Links</button>
              </div>
            </div>
          )}

          {step === 4 && (
            <div className="space-y-5">
              <div>
                <h3 className="text-base font-semibold">Inter-service Links</h3>
                <p className="mt-1 text-xs text-zinc-500">Expose one service to another through an internal HTTP URL.</p>
              </div>
              <div className="space-y-3">
                <div>
                  <h4 className="text-sm font-semibold text-zinc-300">Database Links</h4>
                  <p className="mt-1 text-xs text-zinc-500">Attach a queued PostgreSQL database to a service.</p>
                </div>
                {queuedDatabases.length === 0 ? (
                  <p className="rounded-lg border border-zinc-800 bg-zinc-950/40 px-3 py-2 text-xs text-zinc-500">
                    No databases in this workspace. Add a database in Step 2 to link it here.
                  </p>
                ) : queuedServices.length === 0 ? (
                  <p className="rounded-lg border border-zinc-800 bg-zinc-950/40 px-3 py-2 text-xs text-zinc-500">
                    Add at least one service to create a database link.
                  </p>
                ) : (
                  <form onSubmit={addDatabaseLink} className="grid gap-3 rounded-xl border border-zinc-800 bg-zinc-950/50 p-4 sm:grid-cols-3">
                    <label className="block text-xs font-medium text-zinc-300">Service (Project)
                      <select required value={dbLinkServiceTempId} onChange={(event) => setDbLinkServiceTempId(event.target.value)} className={inputClass}>
                        <option value="">Select service</option>
                        {queuedServices.map((service) => <option key={service.tempId} value={service.tempId}>{service.name}</option>)}
                      </select>
                    </label>
                    <label className="block text-xs font-medium text-zinc-300">Database
                      <select required value={dbLinkDatabaseTempId} onChange={(event) => setDbLinkDatabaseTempId(event.target.value)} className={inputClass}>
                        <option value="">Select database</option>
                        {queuedDatabases.map((database) => <option key={database.tempId} value={database.tempId}>{database.name}</option>)}
                      </select>
                    </label>
                    <label className="block text-xs font-medium text-zinc-300">Environment key
                      <input
                        required
                        value={dbLinkEnvKey}
                        onChange={(event) => setDbLinkEnvKey(event.target.value.toUpperCase())}
                        onBlur={() => setDbLinkEnvKeyTouched(true)}
                        className={`${inputClass} font-mono`}
                        placeholder="DATABASE_URL"
                      />
                      {(dbLinkEnvKeyTouched || dbLinkFormSubmitted) && !/^[A-Z_][A-Z0-9_]*$/.test(dbLinkEnvKey.trim().toUpperCase()) && (
                        <span className="mt-1 block text-[10px] text-rose-300">Use uppercase letters, numbers, and underscores.</span>
                      )}
                    </label>
                    {dbLinkFormError && <p role="alert" className="text-xs text-rose-300 sm:col-span-3">{dbLinkFormError}</p>}
                    <div className="flex justify-end sm:col-span-3">
                      <button type="submit" className="rounded-lg border border-emerald-400/20 bg-emerald-400/10 px-4 py-2.5 text-xs font-semibold text-emerald-200 hover:bg-emerald-400/15">+ Add Database Link</button>
                    </div>
                  </form>
                )}
                <div className="flex flex-wrap gap-2">
                  {queuedDbLinks.map((link) => {
                    const service = queuedServices.find((item) => item.tempId === link.serviceTempId);
                    const database = queuedDatabases.find((item) => item.tempId === link.databaseTempId);
                    return (
                      <div key={link.tempId} className="flex items-center gap-3 rounded-full border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs">
                        <span className="font-mono text-zinc-300">{service?.dnsName ?? service?.name} <span className="text-emerald-300">--[{link.envKey}]--&gt;</span> {database?.name}</span>
                        <button type="button" aria-label="Remove database link" onClick={() => setQueuedDbLinks((links) => links.filter((item) => item.tempId !== link.tempId))} className="text-zinc-500 hover:text-rose-300">×</button>
                      </div>
                    );
                  })}
                  {queuedDbLinks.length === 0 && <p className="text-xs text-zinc-600">No database links queued yet.</p>}
                </div>
              </div>
              <div className="border-t border-zinc-800" />
              <div>
                <h4 className="text-sm font-semibold text-zinc-300">Inter-service DNS Links</h4>
              </div>
              {queuedServices.length < 2 ? (
                <div className="space-y-5">
                  <div className="rounded-xl border border-dashed border-zinc-700 bg-zinc-950/40 px-5 py-10 text-center">
                    <p className="text-sm text-zinc-400">Add at least 2 services to create inter-service links, or continue to Launch.</p>
                    <button type="button" onClick={() => setStep(5)} className="mt-5 rounded-lg bg-emerald-400 px-4 py-2.5 text-sm font-semibold text-zinc-950 hover:bg-emerald-300">
                      Continue to Launch
                    </button>
                  </div>
                  <div className="border-t border-zinc-800 pt-4">
                    <button type="button" onClick={() => setStep(3)} className="rounded-lg border border-zinc-700 px-4 py-2.5 text-sm text-zinc-300 hover:bg-zinc-800">Back</button>
                  </div>
                </div>
              ) : (
                <>
                  <form onSubmit={addServiceLink} className="grid gap-3 rounded-xl border border-zinc-800 bg-zinc-950/50 p-4 sm:grid-cols-3">
                    <label className="block text-xs font-medium text-zinc-300">Source service
                      <select
                        required
                        value={linkSourceServiceTempId}
                        onChange={(event) => {
                          const nextSource = event.target.value;
                          setLinkSourceServiceTempId(nextSource);
                          if (nextSource === linkTargetServiceTempId) setLinkTargetServiceTempId("");
                        }}
                        className={inputClass}
                      >
                        <option value="">Select source</option>
                        {queuedServices.map((service) => <option key={service.tempId} value={service.tempId}>{service.name}</option>)}
                      </select>
                    </label>
                    <label className="block text-xs font-medium text-zinc-300">Connects to (target)
                      <select
                        required
                        value={linkTargetServiceTempId}
                        onChange={(event) => setLinkTargetServiceTempId(event.target.value)}
                        className={inputClass}
                      >
                        <option value="">Select target</option>
                        {queuedServices.filter((service) => service.tempId !== linkSourceServiceTempId).map((service) => (
                          <option key={service.tempId} value={service.tempId}>{service.name}</option>
                        ))}
                      </select>
                    </label>
                    <label className="block text-xs font-medium text-zinc-300">Environment key
                      <input
                        value={linkEnvKey}
                        onChange={(event) => setLinkEnvKey(event.target.value.toUpperCase())}
                        onBlur={() => setLinkEnvKeyTouched(true)}
                        className={`${inputClass} font-mono`}
                        placeholder="API_URL"
                      />
                      {(linkEnvKeyTouched || linkFormSubmitted) && (
                        (() => {
                          const parsedKey = CreateServiceLinkSchema.safeParse({
                            targetProjectId: linkTargetServiceTempId || "target",
                            envKey: linkEnvKey.trim().toUpperCase(),
                            protocol: "http",
                          });
                          const duplicate = queuedServiceLinks.some((link) =>
                            link.sourceServiceTempId === linkSourceServiceTempId &&
                            link.envKey === linkEnvKey.trim().toUpperCase()
                          );
                          const errorMessage = duplicate
                            ? "Environment keys must be unique for each source service."
                            : parsedKey.success
                              ? ""
                              : parsedKey.error.issues[0]?.message ?? "Invalid environment key.";
                          return errorMessage
                            ? <span className="mt-1 block text-[10px] text-rose-300">{errorMessage}</span>
                            : null;
                        })()
                      )}
                    </label>
                    {linkFormError && <p role="alert" className="text-xs text-rose-300 sm:col-span-3">{linkFormError}</p>}
                    <div className="flex items-center justify-between gap-3 sm:col-span-3">
                      <span className="text-[11px] text-zinc-600">Protocol is fixed to HTTP for internal traffic.</span>
                      <button type="submit" className="rounded-lg border border-emerald-400/20 bg-emerald-400/10 px-4 py-2.5 text-xs font-semibold text-emerald-200 hover:bg-emerald-400/15">+ Add Link</button>
                    </div>
                  </form>
                  <div className="flex flex-wrap gap-2">
                    {queuedServiceLinks.map((link) => {
                      const source = queuedServices.find((service) => service.tempId === link.sourceServiceTempId);
                      const target = queuedServices.find((service) => service.tempId === link.targetServiceTempId);
                      return (
                        <div key={link.tempId} className="flex items-center gap-3 rounded-full border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs">
                          <span className="font-mono text-zinc-300">{source?.dnsName ?? source?.name} <span className="text-emerald-300">--[{link.envKey}]--&gt;</span> {target?.dnsName ?? target?.name}</span>
                          <button type="button" aria-label="Remove service link" onClick={() => setQueuedServiceLinks((links) => links.filter((item) => item.tempId !== link.tempId))} className="text-zinc-500 hover:text-rose-300">×</button>
                        </div>
                      );
                    })}
                    {queuedServiceLinks.length === 0 && <p className="text-xs text-zinc-600">No inter-service links queued yet.</p>}
                  </div>
                  <div className="flex justify-between border-t border-zinc-800 pt-4">
                    <button type="button" onClick={() => setStep(3)} className="rounded-lg border border-zinc-700 px-4 py-2.5 text-sm text-zinc-300 hover:bg-zinc-800">Back</button>
                    <button type="button" onClick={() => setStep(5)} className="rounded-lg bg-emerald-400 px-4 py-2.5 text-sm font-semibold text-zinc-950 hover:bg-emerald-300">Continue to Launch</button>
                  </div>
                </>
              )}
            </div>
          )}

          {step === 5 && (
            <div className="space-y-5">
              <div>
                <h3 className="text-base font-semibold">Review & Launch</h3>
                <p className="mt-1 text-xs text-zinc-500">Resources are created in sequence and already completed steps are skipped on retry.</p>
              </div>
              <div className="grid gap-3 rounded-xl border border-zinc-800 bg-zinc-950/50 p-4 sm:grid-cols-2">
                <div><p className="text-[10px] uppercase tracking-wider text-zinc-600">Workspace</p><p className="mt-1 text-sm font-medium text-zinc-200">{name}</p></div>
                <div><p className="text-[10px] uppercase tracking-wider text-zinc-600">Server</p><p className="mt-1 text-sm text-zinc-300">{nodes.find((node) => node.id === nodeId)?.name ?? nodeId}</p></div>
                {description && <p className="text-xs text-zinc-500 sm:col-span-2">{description}</p>}
              </div>
              <div>
                <h4 className="text-xs font-semibold text-zinc-300">Databases</h4>
                <ul className="mt-2 space-y-1 text-xs text-zinc-400">
                  {queuedDatabases.map((database) => <li key={database.tempId}>{database.name} <span className="font-mono text-zinc-600">· POSTGRES</span>{database.dbName ? ` · ${database.dbName}` : ""}</li>)}
                  {queuedDatabases.length === 0 && <li className="text-zinc-600">None</li>}
                </ul>
              </div>
              <div>
                <h4 className="text-xs font-semibold text-zinc-300">Database links</h4>
                <ul className="mt-2 space-y-1 text-xs text-zinc-400">
                  {queuedServices.filter((service) => Boolean(service.databaseTempId)).map((service) => (
                    <li key={`step3-${service.tempId}`}>
                      {service.name}{" --["}{service.envKey}{"]--> "}
                      {queuedDatabases.find((database) => database.tempId === service.databaseTempId)?.name}
                    </li>
                  ))}
                  {queuedDbLinks.map((link) => (
                    <li key={link.tempId}>
                      {queuedServices.find((service) => service.tempId === link.serviceTempId)?.name}{" --["}{link.envKey}{"]--> "}
                      {queuedDatabases.find((database) => database.tempId === link.databaseTempId)?.name}
                    </li>
                  ))}
                  {queuedDbLinks.length === 0 && !queuedServices.some((service) => service.databaseTempId) && <li className="text-zinc-600">None queued</li>}
                </ul>
              </div>
              <div>
                <h4 className="text-xs font-semibold text-zinc-300">Services</h4>
                <ul className="mt-2 space-y-1 text-xs text-zinc-400">
                  {queuedServices.map((service) => <li key={service.tempId}>
                    {serviceSummary(service)}
                    {service.envVars.length > 0 && <span className="ml-2 font-mono text-zinc-600">env: {service.envVars.map((variable) => variable.key).join(", ")}</span>}
                  </li>)}
                  {queuedServices.length === 0 && <li className="text-zinc-600">None queued</li>}
                </ul>
              </div>
              <div>
                <h4 className="text-xs font-semibold text-zinc-300">Inter-service links</h4>
                <ul className="mt-2 space-y-1 text-xs text-zinc-400">
                  {queuedServiceLinks.map((link) => (
                    <li key={link.tempId}>
                      {queuedServices.find((service) => service.tempId === link.sourceServiceTempId)?.dnsName}
                      {" --["}{link.envKey}{"]--> "}
                      {queuedServices.find((service) => service.tempId === link.targetServiceTempId)?.dnsName}
                      <span className="ml-2 text-zinc-600">http</span>
                    </li>
                  ))}
                  {queuedServiceLinks.length === 0 && <li className="text-zinc-600">None queued</li>}
                </ul>
              </div>
              {(provisioning || launchError || Object.keys(progress).length > 0) && (
                <div className="rounded-xl border border-zinc-800 bg-zinc-950/50 p-4">
                  <h4 className="text-xs font-semibold text-zinc-300">Launch progress</h4>
                  <ul className="mt-3 space-y-2">
                    {progressRows().map((row) => {
                      const status = progress[row.key] ?? "pending";
                      return (
                        <li key={row.key} className="flex items-center gap-2 text-xs">
                          <span className="flex h-4 w-4 items-center justify-center">{statusIcon(status)}</span>
                          <span className={status === "error" ? "text-rose-200" : status === "done" ? "text-zinc-300" : "text-zinc-500"}>{row.label}</span>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
              {launchError && <p role="alert" className="rounded-lg border border-rose-400/20 bg-rose-400/5 px-3 py-2 text-sm text-rose-200">{launchError}</p>}
              <div className="flex justify-between border-t border-zinc-800 pt-4">
                <button type="button" disabled={provisioning || Boolean(realWorkspaceId)} onClick={() => setStep(4)} className="rounded-lg border border-zinc-700 px-4 py-2.5 text-sm text-zinc-300 hover:bg-zinc-800 disabled:opacity-40">Back</button>
                <div className="flex gap-2">
                  <button type="button" disabled={provisioning} onClick={onClose} className="rounded-lg border border-zinc-700 px-4 py-2.5 text-sm text-zinc-300 hover:bg-zinc-800 disabled:opacity-40">Cancel</button>
                  <button type="button" disabled={provisioning} onClick={() => void launchWorkspace()} className="rounded-lg bg-emerald-400 px-4 py-2.5 text-sm font-semibold text-zinc-950 hover:bg-emerald-300 disabled:cursor-wait disabled:opacity-50">
                    {provisioning ? "Launching…" : launchError ? "Retry" : "Create & Deploy Workspace"}
                  </button>
                </div>
              </div>
            </div>
          )}

          {step !== 5 && (
            <div className="mt-5 flex justify-end border-t border-zinc-800 pt-4">
              <button type="button" disabled={provisioning} onClick={onClose} className="rounded-lg border border-zinc-700 px-4 py-2.5 text-sm text-zinc-300 hover:bg-zinc-800 disabled:opacity-40">Cancel</button>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
