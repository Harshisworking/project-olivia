import {
  DeployAcceptedResponseSchema,
  NodeHealthResponse,
  NodeHealthResponseSchema,
  type DeployAcceptedResponse,
  type DeployRequest,
  type NetworkAttachPayload,
} from "@olivia/shared";
import type { ServerNode } from "@prisma/client";
import { z } from "zod";
import { decryptSecret } from "@/lib/crypto";

type AgentNode = Pick<ServerNode, "tailscaleIp" | "agentPort" | "agentSecret">;

export const AgentContainerStatusSchema = z.object({
  status: z.enum([
    "running",
    "exited",
    "paused",
    "restarting",
    "dead",
    "missing",
    "unreachable",
    "not_deployed",
  ]),
  running: z.boolean(),
});
export type AgentContainerStatus = z.infer<typeof AgentContainerStatusSchema>;

function agentUrl(node: AgentNode): string {
  return `http://${node.tailscaleIp}:${node.agentPort}`;
}

function agentHeaders(node: AgentNode): HeadersInit {
  return { "x-agent-secret": decryptSecret(node.agentSecret) };
}

async function readAgentError(response: Response): Promise<string> {
  const text = await response.text().catch(() => "");
  if (!text) return "";
  try {
    const json = JSON.parse(text) as { error?: unknown };
    if (typeof json.error === "string" && json.error) {
      return json.error;
    }
  } catch {
    // fall back to raw text
  }
  return text;
}

export async function getAgentContainerStatus(
  node: AgentNode,
  containerId: string,
): Promise<AgentContainerStatus> {
  try {
    const response = await fetch(
      `${agentUrl(node)}/containers/${encodeURIComponent(containerId)}`,
      {
        method: "GET",
        headers: agentHeaders(node),
        signal: AbortSignal.timeout(3000),
      },
    );

    if (response.status === 404) {
      return { status: "missing", running: false };
    }
    if (!response.ok) {
      return { status: "unreachable", running: false };
    }

    const result = AgentContainerStatusSchema.safeParse(await response.json());
    if (!result.success) {
      return { status: "unreachable", running: false };
    }
    return result.data;
  } catch {
    return { status: "unreachable", running: false };
  }
}

export async function checkNodeHealth(node: AgentNode): Promise<NodeHealthResponse | null> {
  try {
    const response = await fetch(`${agentUrl(node)}/health`, {
      method: "GET",
      signal: AbortSignal.timeout(3000),
    });

    if (!response.ok) {
      return null;
    }

    const result = NodeHealthResponseSchema.safeParse(await response.json());
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

export async function triggerAgentDeploy(
  node: AgentNode,
  payload: DeployRequest,
): Promise<DeployAcceptedResponse> {
  const response = await fetch(`${agentUrl(node)}/deploy`, {
    method: "POST",
    headers: {
      ...agentHeaders(node),
      "content-type": "application/json",
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(10_000),
  });

  if (!response.ok) {
    const detail = await readAgentError(response);
    throw new Error(
      `Agent deploy request failed with HTTP ${response.status}${detail ? `: ${detail}` : ""}`,
    );
  }

  return DeployAcceptedResponseSchema.parse(await response.json());
}

export async function attachContainerToNetworkOnNode(
  node: AgentNode,
  payload: NetworkAttachPayload,
): Promise<void> {
  const response = await fetch(`${agentUrl(node)}/networks/attach`, {
    method: "POST",
    headers: {
      ...agentHeaders(node),
      "content-type": "application/json",
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(10_000),
  });

  if (!response.ok) {
    const detail = await readAgentError(response);
    throw new Error(
      `Agent /networks/attach returned HTTP ${response.status}${detail ? `: ${detail}` : ""}`,
    );
  }
}

export async function controlAgentContainer(
  node: AgentNode,
  containerId: string,
  action: "stop" | "restart" | "delete" | "start",
  subdomain?: string,
): Promise<void> {
  const method = action === "delete" ? "DELETE" : "POST";
  const query =
    action === "delete" && subdomain ? `?subdomain=${encodeURIComponent(subdomain)}` : "";

  const response = await fetch(
    `${agentUrl(node)}/containers/${encodeURIComponent(containerId)}${query}`,
    {
      method,
      headers:
        action === "delete"
          ? agentHeaders(node)
          : {
              ...agentHeaders(node),
              "content-type": "application/json",
            },
      ...(action !== "delete" ? { body: JSON.stringify({ action }) } : {}),
      signal: AbortSignal.timeout(25_000),
    },
  );

  if (!response.ok) {
    const detail = await readAgentError(response);
    throw new Error(
      `Agent container ${action} failed with HTTP ${response.status}${detail ? `: ${detail}` : ""}`,
    );
  }
}
