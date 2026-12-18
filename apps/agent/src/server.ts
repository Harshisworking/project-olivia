import Fastify from "fastify";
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
  removeDockerVolume,
  provisionDatabaseContainer,
  attachContainerToNetwork,
} from "./docker.js";
import { runCommand } from "./runner.js";
import { agentInfo } from "./agentInfo.js";
import { spawn } from "node:child_process";
import * as readline from "node:readline/promises";
import { removeNginxVhost, writeNginxVhost } from "./nginx.js";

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
    }
  | {
      deploymentId: string;
      status: "FAILED";
      error: string;
    };

const app = Fastify({ logger: true });
const deploymentLogs = new Map<string, DeploymentLogStream>();

const deployPayloadSchema = DeployRequestSchema.pick({
  deploymentId: true,
  projectSlug: true,
  subdomain: true,
  repoUrl: true,
  branch: true,
  hostPort: true,
  envVars: true,
  networkName: true,
  callbackUrl: true,
});

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// 1. Unauthenticated health check for uptime monitoring
app.get("/health", async (): Promise<NodeHealthResponse> => agentInfo());

// 2. Shared-secret auth guard on every non-health route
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
  });

  if (!response.ok) {
    throw new Error(`Callback returned HTTP ${response.status}`);
  }
}

async function deployInBackground(payload: DeployPayload, stream: DeploymentLogStream): Promise<void> {
  const onLog = (line: string) => {
    if (!line) return;
    stream.logs.push(line);
    for (const listener of stream.listeners) {
      listener({ type: "log", line });
    }
  };

  let callback: DeployCallback;
  try {
    const result = await deployContainer({
      deploymentId: payload.deploymentId,
      projectSlug: payload.projectSlug,
      repoUrl: payload.repoUrl,
      branch: payload.branch,
      hostPort: payload.hostPort,
      envVars: payload.envVars,
      networkName: payload.networkName,
      onLog,
    });

    const { hostname } = await writeNginxVhost(payload.subdomain, payload.hostPort);

    onLog(`Nginx vhost configured: https://${hostname}`);

    callback = {
      deploymentId: payload.deploymentId,
      status: "RUNNING",
      containerId: result.containerId,
      runtime: result.runtime,
      containerPort: result.containerPort,
    };
  } catch (error) {
    const message = getErrorMessage(error);
    onLog(`Deployment failed: ${message}`);
    callback = {
      deploymentId: payload.deploymentId,
      status: "FAILED",
      error: message,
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

// 3. Trigger async container deployment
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

// 4. Inspect live Docker container runtime status
app.get<{ Params: { containerId: string } }>("/containers/:containerId", async (request, reply) => {
  const { containerId } = request.params;
  if (!containerId || !/^[a-zA-Z0-9_.-]+$/.test(containerId)) {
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

// 5. Container lifecycle actions (start / stop / restart)
app.post<{ Params: { containerId: string } }>("/containers/:containerId", async (request, reply) => {
  if (!request.params.containerId || !/^[a-zA-Z0-9_.-]+$/.test(request.params.containerId)) {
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

app.get<{ Params: { containerId: string } }>("/containers/:containerId/logs", async (request, reply) => {
  if (!request.params.containerId || !/^[a-zA-Z0-9_.-]+$/.test(request.params.containerId)) {
    return reply.code(400).send({ error: "Invalid container ID" });
  }

  const response = reply.raw;
  reply.hijack();
  response.writeHead(200, {
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-cache",
    connection: "keep-alive",
    "x-accel-buffering": "no",
  });

  const child = spawn("docker", ["logs", "--tail", "200", "-f", request.params.containerId], { shell: false });
  const stdoutRl = readline.createInterface({
    input: child.stdout,
    crlfDelay: Infinity,
  });

  const stderrRl = readline.createInterface({
    input: child.stderr,
    crlfDelay: Infinity,
  });

  const sendLine = (line: string) => {
    if (!line || response.writableEnded) return;
    response.write(`event: log\ndata: ${line}\n\n`);
  };

  stdoutRl.on("line", sendLine);
  stderrRl.on("line", sendLine);

  child.on("close", () => {
    stdoutRl.close();
    stderrRl.close();
    if (!response.writableEnded) response.end();
  });

  child.on("error", (err) => {
    stdoutRl.close();
    stderrRl.close();
    if (!response.writableEnded) {
      response.write(`event: error\ndata: ${err.message}\n\n`);
      response.end();
    }
  });

  request.raw.on("close", () => {
    stdoutRl.close();
    stderrRl.close();
    child.kill("SIGTERM");
    response.end();
  });
});

// 6. Stream build logs via Server-Sent Events (SSE)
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

// 7. Legacy container lifecycle controls
app.post<{ Params: { id: string } }>("/containers/:id/stop", async (request, reply) => {
  try {
    await runCommand("docker", ["stop", request.params.id]);
    return { stopped: true };
  } catch (error) {
    return reply.code(500).send({ error: getErrorMessage(error) });
  }
});

app.post<{ Params: { id: string } }>("/containers/:id/restart", async (request, reply) => {
  try {
    await runCommand("docker", ["restart", request.params.id]);
    return { restarted: true };
  } catch (error) {
    return reply.code(500).send({ error: getErrorMessage(error) });
  }
});

app.delete<{
  Params: { id: string };
  Querystring: { subdomain?: string };
}>("/containers/:id", async (request, reply) => {
  try {
    await runCommand("docker", ["rm", "-f", request.params.id]);

    if (request.query.subdomain) {
      await removeNginxVhost(request.query.subdomain).catch((err) => {
        request.log.warn(
          { err, subdomain: request.query.subdomain },
          "Failed to remove Nginx vhost"
        );
      });
    }

    return { deleted: true };
  } catch (error) {
    return reply.code(500).send({ error: getErrorMessage(error) });
  }
});

// 8. Provision managed database containers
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

// 9. Remove Docker volumes
app.delete<{ Params: { volumeName: string } }>("/volumes/:volumeName", async (request, reply) => {
  const { volumeName } = request.params;
  if (!/^[a-zA-Z0-9_.-]+$/.test(volumeName) || !volumeName.startsWith("olivia-vol-")) {
    return reply.code(400).send("Invalid volume name");
  }
  try {
    await removeDockerVolume(volumeName);
    return { deleted: true };
  } catch (error) {
    return reply.code(500).send({ error: getErrorMessage(error) });
  }
});

// 10. Attach container to a private Docker bridge network
app.post("/networks/attach", async (request, reply) => {
  const parsed = NetworkAttachPayloadSchema.safeParse(request.body);
  if (!parsed.success) {
    return reply.code(400).send({
      error: "Invalid payload",
      details: parsed.error.flatten(),
    });
  }

  const { networkName, containerId } = parsed.data;
  try {
    await attachContainerToNetwork(networkName, containerId);
    return reply.code(200).send({ ok: true, networkName, containerId });
  } catch (error) {
    return reply.code(500).send({ error: getErrorMessage(error) });
  }
});

const port = Number(process.env.PORT ?? 9876);
const host = process.env.HOST ?? "0.0.0.0";

await app.listen({ port, host });
