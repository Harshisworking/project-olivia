import { requireSession } from "@/lib/auth-guard";
import { db } from "@/lib/db";
import { controlAgentContainer } from "@/lib/agent-client";
import { decryptSecret } from "@/lib/crypto";
import { UpdateWorkspaceSchema } from "@olivia/shared";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(
  _req: Request,
  context: RouteContext
): Promise<Response> {
  const { session, error } = await requireSession();
  if (error) return error;

  const { id } = await context.params;

  try {
    const workspace = await db.workspace.findFirst({
      where: {
        id,
        userId: session.user.id,
      },
      include: {
        node: {
          select: {
            id: true,
            name: true,
            status: true,
          },
        },
        projects: {
          include: {
            deployments: {
              orderBy: { startedAt: "desc" },
              take: 1,
            },
            databaseLinks: true,
            outgoingLinks: {
              include: {
                targetProject: {
                  select: {
                    id: true,
                    name: true,
                    slug: true,
                    dnsName: true,
                    containerPort: true,
                  },
                },
              },
            },
            incomingLinks: true,
          },
          orderBy: { createdAt: "desc" },
        },
        databases: {
          orderBy: { createdAt: "desc" },
        },
      },
    });

    if (!workspace) {
      return Response.json({ error: "Workspace not found" }, { status: 404 });
    }

    return Response.json({ workspace }, { status: 200 });
  } catch (err) {
    console.error("error from GET /api/workspaces/[id]:", err);
    return Response.json(
      { error: "Something went wrong, try again later" },
      { status: 500 }
    );
  }
}

export async function PATCH(
  req: Request,
  context: RouteContext
): Promise<Response> {
  const { session, error } = await requireSession();
  if (error) return error;

  const { id } = await context.params;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = UpdateWorkspaceSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: "Invalid workspace payload", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  try {
    const existing = await db.workspace.findFirst({
      where: {
        id,
        userId: session.user.id,
      },
      select: { id: true },
    });

    if (!existing) {
      return Response.json({ error: "Workspace not found" }, { status: 404 });
    }

    const workspace = await db.workspace.update({
      where: { id },
      data: parsed.data,
    });

    return Response.json({ workspace }, { status: 200 });
  } catch (err) {
    console.error("error from PATCH /api/workspaces/[id]:", err);
    return Response.json(
      { error: "Something went wrong, try again later" },
      { status: 500 }
    );
  }
}

export async function DELETE(
  _req: Request,
  context: RouteContext
): Promise<Response> {
  const { session, error } = await requireSession();
  if (error) return error;

  const { id } = await context.params;

  try {
    const workspace = await db.workspace.findFirst({
      where: {
        id,
        userId: session.user.id,
      },
      include: {
        projects: true,
        databases: true,
        node: true,
      },
    });

    if (!workspace) {
      return Response.json({ error: "Workspace not found" }, { status: 404 });
    }

    // Remove project containers and their Nginx vhosts before deleting workspace data.
    for (const project of workspace.projects) {
      if (!project.containerId) continue;

      try {
        await controlAgentContainer(
          workspace.node,
          project.containerId,
          "delete",
          project.subdomain,
        );
      } catch (agentErr) {
        const message = agentErr instanceof Error ? agentErr.message : String(agentErr);
        if (message.includes("HTTP 404")) continue;
        console.warn(
          `[DELETE /api/workspaces/${id}] Failed to remove container ${project.containerId}:`,
          agentErr
        );
        return Response.json(
          { error: `Could not remove project container ${project.containerId}: ${message}` },
          { status: 502 }
        );
      }
    }

    // Remove managed database containers on the same agent.
    for (const database of workspace.databases) {
      if (!database.containerId) continue;

      try {
        await controlAgentContainer(workspace.node, database.containerId, "delete");
      } catch (agentErr) {
        const message = agentErr instanceof Error ? agentErr.message : String(agentErr);
        if (message.includes("HTTP 404")) continue;
        console.warn(
          `[DELETE /api/workspaces/${id}] Failed to remove database container ${database.containerId}:`,
          agentErr
        );
        return Response.json(
          { error: `Could not remove database container ${database.containerId}: ${message}` },
          { status: 502 }
        );
      }
    }

    // Remove the workspace Docker bridge network only after all child containers are gone.
    try {
      const agentUrl = `http://${workspace.node.tailscaleIp}:${workspace.node.agentPort}`;
      const agentRes = await fetch(
        `${agentUrl}/networks/${encodeURIComponent(workspace.networkName)}`,
        {
          method: "DELETE",
          headers: {
            "x-agent-secret": decryptSecret(workspace.node.agentSecret),
          },
          signal: AbortSignal.timeout(20_000),
        },
      );
      if (!agentRes.ok && agentRes.status !== 404) {
        const body = await agentRes.text().catch(() => "");
        throw new Error(`Agent network deletion failed with HTTP ${agentRes.status}${body ? `: ${body}` : ""}`);
      }
    } catch (netErr) {
      const message = netErr instanceof Error ? netErr.message : String(netErr);
      console.error(
        `[DELETE /api/workspaces/${id}] Failed to remove network ${workspace.networkName}:`,
        netErr,
      );
      return Response.json(
        { error: `Could not remove workspace network ${workspace.networkName}: ${message}` },
        { status: 502 }
      );
    }

    // Delete the workspace row only after agent teardown succeeds.
    await db.workspace.delete({
      where: { id },
    });

    return Response.json({ deleted: true }, { status: 200 });
  } catch (err) {
    console.error("error from DELETE /api/workspaces/[id]:", err);
    return Response.json(
      { error: "Something went wrong, try again later" },
      { status: 500 }
    );
  }
}
