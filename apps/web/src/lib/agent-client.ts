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
      headers: agentHeaders(node),
      signal: AbortSignal.timeout(3000),
    });

    const parsedResponse = await response.json();
    NodeHealthResponseSchema.safeParse(parsedResponse);

    return parsedResponse;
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
  });

  if (!response.ok) {
    throw new Error(`Agent deploy request failed with HTTP ${response.status}`);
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
  });

  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new Error(`Agent /networks/attach returned HTTP ${response.status}: ${text}`);
  }
}

function getEndPoint(action: "stop" | "restart" | "delete" | "start"): string {
  if (action === "delete" || action === "start") {
    return "";
  }
  return `/${action}`;
}

export async function controlAgentContainer(
  node: AgentNode,
  containerId: string,
  action: "stop" | "restart" | "delete" | "start",
  subdomain?: string,
): Promise<void> {
  const method = action === "delete" ? "DELETE" : "POST";
  const endpointAction = getEndPoint(action);
  const query =
    action === "delete" && subdomain ? `?subdomain=${encodeURIComponent(subdomain)}` : "";

  const response = await fetch(
    `${agentUrl(node)}/containers/${encodeURIComponent(containerId)}${endpointAction}${query}`,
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
    },
  );

  if (!response.ok) {
    throw new Error(`Agent container ${action} failed with HTTP ${response.status}`);
  }
}
