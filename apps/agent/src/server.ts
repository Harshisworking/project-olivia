import Fastify from "fastify";
import { spawn } from "node:child_process";
import * as readline from "node:readline/promises";
import {
  DeployRequestSchema,
  type DeployRequest,
  type DeployAcceptedResponse,
  type DetectedRuntime,
  NodeHealthResponse,
  ContainerControlRequestSchema,
  type ContainerControlResponse,
  ProvisionDatabaseAgentPayloadSchema,
  NetworkAttachPayloadSchema,
} from "@olivia/shared";
import {
  deployContainer,
  controlContainer,
  containerExists,
  removeDockerVolume,
  removeDockerNetwork,
  provisionDatabaseContainer,
  attachContainerToNetwork,
} from "./docker.js";
import { runCommand } from "./runner.js";
import { agentInfo } from "./agentInfo.js";
import { removeNginxVhost, writeNginxVhost } from "./nginx.js";

// ---------------------------------------------------------------------------
// Types & Schemas
// ---------------------------------------------------------------------------

type DeployPayload = Pick<
  DeployRequest,
  | "deploymentId"
  | "projectSlug"
  | "subdomain"
  | "repoUrl"
  | "branch"
  | "hostPort"
  | "envVars"
  | "networkName"
  | "networkAlias"
  | "githubToken"
  | "callbackUrl"
>;

type LogEvent = { type: "log"; line: string } | { type: "done" };

type DeploymentLogStream = {
  logs: string[];
  done: boolean;
  listeners: Set<(event: LogEvent) => void>;
};

type DeployCallback =
  | {
    deploymentId: string;
    status: "RUNNING";
    containerId: string;
    runtime: DetectedRuntime;
    containerPort: number;
    buildLogs: string;
  }
  | {
    deploymentId: string;
    status: "FAILED";
    error: string;
    buildLogs: string;
  };

const deployPayloadSchema = DeployRequestSchema.pick({
  deploymentId: true,
  projectSlug: true,
  subdomain: true,
  repoUrl: true,
  branch: true,
  hostPort: true,
  envVars: true,
  networkName: true,
  networkAlias: true,
  githubToken: true,
  callbackUrl: true,
});

// ---------------------------------------------------------------------------
// App State & Instances
// ---------------------------------------------------------------------------

const app = Fastify({ logger: true });
const deploymentLogs = new Map<string, DeploymentLogStream>();
const MAX_BUILD_LOG_BYTES = 200 * 1024;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const DOCKER_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/;


function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function appendCappedBuildLog(current: string, chunk: string): string {
  const combined = Buffer.from(current + chunk, "utf8");
  if (combined.length <= MAX_BUILD_LOG_BYTES) return combined.toString("utf8");

  let start = combined.length - MAX_BUILD_LOG_BYTES;
  while ((combined[start] & 0xc0) === 0x80) start += 1;
  return combined.subarray(start).toString("utf8");
}

async function postCallback(callbackUrl: string, payload: DeployCallback): Promise<void> {
  const secret = process.env.AGENT_SECRET;
  if (!secret) {
    throw new Error("AGENT_SECRET is not configured");
  }

  const response = await fetch(callbackUrl, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-agent-secret": secret,
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(10_000),
  });

  if (!response.ok) {
    throw new Error(`Callback returned HTTP ${response.status}`);
  }
}

async function deployInBackground(payload: DeployPayload, stream: DeploymentLogStream): Promise<void> {
  let buildLogs = "";
  const onLog = (line: string) => {
    if (!line) return;
    buildLogs = appendCappedBuildLog(buildLogs, line);
    stream.logs.push(line);
    for (const listener of stream.listeners) {
      listener({ type: "log", line });
    }
  };

  let callback: DeployCallback;
  let createdContainerId: string | undefined;

  try {
    const result = await deployContainer({
      deploymentId: payload.deploymentId,
      projectSlug: payload.projectSlug,
      repoUrl: payload.repoUrl,
      branch: payload.branch,
      hostPort: payload.hostPort,
      envVars: payload.envVars,
      networkName: payload.networkName,
      networkAlias: payload.networkAlias,
      gitToken: payload.githubToken,
      onLog,
    });

    createdContainerId = result.containerId;

    const { hostname } = await writeNginxVhost(payload.subdomain, payload.hostPort);

    onLog(`Nginx vhost configured: https://${hostname}`);

    callback = {
      deploymentId: payload.deploymentId,
      status: "RUNNING",
      containerId: result.containerId,
      runtime: result.runtime,
      containerPort: result.containerPort,
      buildLogs,
    };
  } catch (error) {
    const message = getErrorMessage(error);
    onLog(`Deployment failed: ${message}`);

    if (createdContainerId) {
      onLog(`Rolling back container ${createdContainerId}...`);
      try {
        await runCommand("docker", ["rm", "-f", createdContainerId]);
        onLog(`Rolled back container ${createdContainerId}`);
      } catch (rollbackError) {
        onLog(`Rollback failed for ${createdContainerId}: ${getErrorMessage(rollbackError)}`);
      }
    }

    callback = {
      deploymentId: payload.deploymentId,
      status: "FAILED",
      error: message,
      buildLogs,
    };
  }

  try {
    await postCallback(payload.callbackUrl, callback);
  } catch (error) {
    onLog(`Callback failed: ${getErrorMessage(error)}`);
  } finally {
    stream.done = true;
    for (const listener of stream.listeners) {
      listener({ type: "done" });
    }
    setTimeout(() => {
      deploymentLogs.delete(payload.deploymentId);
    }, 15 * 60_000).unref();
  }
}


// ---------------------------------------------------------------------------
// Auth Guard
// ---------------------------------------------------------------------------

// Shared-secret auth guard on every non-health route
app.addHook("onRequest", async (request, reply) => {
  const path = request.url.split("?", 1)[0];
  if (request.method === "GET" && path === "/health") {
    return;
  }

  const secret = process.env.AGENT_SECRET;
  if (!secret || request.headers["x-agent-secret"] !== secret) {
    return reply.code(401).send({ error: "Unauthorized" });
  }
});

// ---------------------------------------------------------------------------
// Routes: Health & Deployments
// ---------------------------------------------------------------------------

// Unauthenticated health check for uptime monitoring
app.get("/health", async (): Promise<NodeHealthResponse> => agentInfo());

// Trigger async container deployment
app.post("/deploy", async (request, reply) => {
  const parsed = deployPayloadSchema.safeParse(request.body);
  if (!parsed.success) {
    return reply.code(400).send({
      error: "Invalid deployment payload",
      details: parsed.error.issues,
    });
  }

  const payload: DeployPayload = parsed.data;
  const stream: DeploymentLogStream = {
    logs: [],
    done: false,
    listeners: new Set(),
  };

  const existing = deploymentLogs.get(payload.deploymentId);
  if (existing && !existing.done) {
    return reply.code(409).send({ error: "Deployment already in progress" });
  }

  deploymentLogs.set(payload.deploymentId, stream);

  const response: DeployAcceptedResponse = {
    accepted: true,
    deploymentId: payload.deploymentId,
  };

  reply.code(202).send(response);
  setImmediate(() => {
    void deployInBackground(payload, stream);
  });
});

// Stream build logs via Server-Sent Events (SSE)
app.get<{ Params: { id: string } }>("/deployments/:id/logs", async (request, reply) => {
  const stream = deploymentLogs.get(request.params.id);
  if (!stream) {
    return reply.code(404).send({ error: "Deployment not found" });
  }

  const response = reply.raw;
  reply.hijack();
  response.writeHead(200, {
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-cache",
    connection: "keep-alive",
    "x-accel-buffering": "no",
  });

  const writeLog = (line: string) => {
    const dataLines = line.split(/\r?\n/);
    response.write(`event: log\n${dataLines.map((part) => `data: ${part}`).join("\n")}\n\n`);
  };

  for (const line of stream.logs) {
    writeLog(line);
  }

  const cleanup = () => {
    stream.listeners.delete(listener);
  };

  const listener = (event: LogEvent) => {
    if (event.type === "done") {
      response.write("event: done\ndata: done\n\n");
      response.end();
      cleanup();
      return;
    }
    writeLog(event.line);
  };

  request.raw.on("close", cleanup);

  if (stream.done) {
    response.write("event: done\ndata: done\n\n");
    response.end();
    cleanup();
  } else {
    stream.listeners.add(listener);
  }
});

// ---------------------------------------------------------------------------
// Routes: Containers
// ---------------------------------------------------------------------------

// Inspect live Docker container runtime status
app.get<{ Params: { containerId: string } }>("/containers/:containerId", async (request, reply) => {
  const { containerId } = request.params;
  if (!containerId || !DOCKER_NAME_RE.test(containerId)) {
    return reply.code(400).send({ error: "Invalid container ID" });
  }

  try {
    const result = await runCommand("docker", [
      "inspect",
      "--format",
      "{{.State.Status}}",
      containerId,
    ]);
    const stdout = typeof result === "string" ? result : result.stdout;
    const status = stdout.trim().toLowerCase() || "unknown";
    return {
      containerId,
      status,
      running: status === "running",
    };
  } catch (error) {
    const message = getErrorMessage(error);
    if (message.includes("No such object") || message.includes("No such container")) {
      return reply.code(404).send({ error: "Container not found" });
    }
    return reply.code(500).send({ error: message });
  }
});

// Container lifecycle actions (start / stop / restart)
app.post<{ Params: { containerId: string } }>("/containers/:containerId", async (request, reply) => {
  if (!request.params.containerId || !DOCKER_NAME_RE.test(request.params.containerId)) {
    return reply.code(400).send({ error: "Invalid container ID" });
  }

  const parsed = ContainerControlRequestSchema.safeParse(request.body);
  if (!parsed.success) {
    return reply.code(400).send({ error: "Invalid container action", details: parsed.error.issues });
  }

  try {
    await controlContainer(request.params.containerId, parsed.data.action);
    const response: ContainerControlResponse = {
      ok: true,
      containerId: request.params.containerId,
      action: parsed.data.action,
    };
    return response;
  } catch (error) {
    return reply.code(500).send({ error: getErrorMessage(error) });
  }
});

// Stream live Docker container logs via SSE
app.get<{ Params: { containerId: string } }>("/containers/:containerId/logs", async (request, reply) => {
  if (!request.params.containerId || !DOCKER_NAME_RE.test(request.params.containerId)) {
    return reply.code(400).send({ error: "Invalid container ID" });
  }

  const exists = await containerExists(request.params.containerId);
  if (!exists) {
    return reply.code(404).send({ error: "Container not found" });
  }

  const response = reply.raw;
  reply.hijack();
  response.writeHead(200, {
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-cache, no-transform",
    connection: "keep-alive",
    "x-accel-buffering": "no",
  });
  response.flushHeaders();

  const child = spawn("docker", ["logs", "--tail", "100", "-f", request.params.containerId], { shell: false });
  const stdoutRl = readline.createInterface({
    input: child.stdout,
    crlfDelay: Infinity,
  });

  const stderrRl = readline.createInterface({
    input: child.stderr,
    crlfDelay: Infinity,
  });

  let closed = false;

  const closeStream = () => {
    if (closed) return;
    closed = true;
    stdoutRl.close();
    stderrRl.close();
    if (!child.killed) {
      child.kill("SIGTERM");
    }
    if (!response.writableEnded) {
      response.end();
    }
  };

  const sendLine = (line: string) => {
    if (closed || response.writableEnded) return;
    const formatted = line
      .split(/\r?\n/)
      .map((part) => `data: ${part}`)
      .join("\n");
    response.write(`event: log\n${formatted}\n\n`);
  };

  stdoutRl.on("line", sendLine);
  stderrRl.on("line", (line) => {
    if (line.includes("No such container") && !response.writableEnded) {
      response.write(`event: error\ndata: ${JSON.stringify({ terminal: true, message: "Container not found" })}\n\n`);
      closeStream();
      return;
    }
    sendLine(line);
  });

  child.on("close", closeStream);

  child.on("error", () => closeStream());

  response.on("close", closeStream);
});

// Remove container and optional Nginx vhost
app.delete<{
  Params: { id: string };
  Querystring: { subdomain?: string };
}>("/containers/:id", async (request, reply) => {
  if (!request.params.id || !DOCKER_NAME_RE.test(request.params.id)) {
    return reply.code(400).send({ error: "Invalid container ID" });
  }

  let deleteError: unknown = null;
  try {
    await runCommand("docker", ["rm", "-f", request.params.id]);
  } catch (error) {
    const message = getErrorMessage(error);
    if (!/no such container|no such object/i.test(message)) {
      deleteError = error;
    }
  }

  if (request.query.subdomain) {
    await removeNginxVhost(request.query.subdomain).catch((err) => {
      request.log.warn(
        { err, subdomain: request.query.subdomain },
        "Failed to remove Nginx vhost"
      );
    });
  }

  if (deleteError) {
    return reply.code(500).send({ error: getErrorMessage(deleteError) });
  }

  return { deleted: true };
});


// ---------------------------------------------------------------------------
// Routes: Databases & Volumes
// ---------------------------------------------------------------------------

// Provision managed database containers
app.post("/databases/provision", async (request, reply) => {
  const parsed = ProvisionDatabaseAgentPayloadSchema.safeParse(request.body);
  if (!parsed.success) {
    return reply.code(400).send({ error: "Invalid payload", details: parsed.error.flatten() });
  }

  const data = parsed.data;

  try {
    const provisioned = await provisionDatabaseContainer(data);
    return reply.code(201).send(provisioned);
  } catch (err) {
    return reply.code(500).send({ error: err instanceof Error ? err.message : "Failed to provision database" });
  }
});

// Remove Docker volumes
app.delete<{ Params: { volumeName: string } }>("/volumes/:volumeName", async (request, reply) => {
  const { volumeName } = request.params;
  if (!DOCKER_NAME_RE.test(volumeName) || !volumeName.startsWith("olivia-vol-")) {
    return reply.code(400).send({ error: "Invalid volume name" });
  }
  try {
    await removeDockerVolume(volumeName);
    return { deleted: true };
  } catch (error) {
    return reply.code(500).send({ error: getErrorMessage(error) });
  }
});

// ---------------------------------------------------------------------------
// Routes: Networks
// ---------------------------------------------------------------------------

// Attach container to a private Docker bridge network
app.post("/networks/attach", async (request, reply) => {
  const parsed = NetworkAttachPayloadSchema.safeParse(request.body);
  if (!parsed.success) {
    return reply.code(400).send({
      error: "Invalid payload",
      details: parsed.error.flatten(),
    });
  }

  const { networkName, containerId, alias } = parsed.data;
  try {
    await attachContainerToNetwork(networkName, containerId, alias);
    return reply.code(200).send({ ok: true, networkName, containerId, alias });
  } catch (error) {
    return reply.code(500).send({ error: getErrorMessage(error) });
  }
});

// Remove a workspace Docker bridge network
app.delete<{ Params: { networkName: string } }>("/networks/:networkName", async (request, reply) => {
  const { networkName } = request.params;
  if (!DOCKER_NAME_RE.test(networkName) || !networkName.startsWith("olivia-net-")) {
    return reply.code(400).send({ error: "Invalid network name" });
  }
  try {
    await removeDockerNetwork(networkName);
    return { deleted: true };
  } catch (error) {
    return reply.code(500).send({ error: getErrorMessage(error) });
  }
});

// ---------------------------------------------------------------------------
// Server Startup
// ---------------------------------------------------------------------------

const port = Number(process.env.PORT ?? 9876);
const host = process.env.HOST ?? "0.0.0.0";

if (!process.env.AGENT_SECRET) {
  throw new Error("AGENT_SECRET is not configured");
}


await app.listen({ port, host });
