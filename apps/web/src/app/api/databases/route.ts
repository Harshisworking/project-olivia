import crypto from "node:crypto";
import { NextResponse } from "next/server";
import {
  CreateDatabaseRequestSchema,
  ProvisionDatabaseAgentResponseSchema,
  type ProvisionDatabaseAgentPayload,
} from "@olivia/shared";
import { UserRole } from "@prisma/client";
import { db } from "@/lib/db";
import { requireSession } from "@/lib/auth-guard";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { formatDatabaseInstance } from "@/lib/database-uri";
import { attachContainerToNetworkOnNode } from "@/lib/agent-client";

const DB_PORT_MIN = 20001;
const DB_PORT_MAX = 30000;

async function allocateFreeDatabasePort(nodeId: string): Promise<number> {
  const [usedDbPorts, usedProjectPorts] = await Promise.all([
    db.databaseInstance.findMany({
      where: { nodeId },
      select: { hostPort: true },
    }),
    db.project.findMany({
      where: { nodeId },
      select: { hostPort: true },
    }),
  ]);

  const taken = new Set<number>([
    ...usedDbPorts.map((d) => d.hostPort),
    ...usedProjectPorts.map((p) => p.hostPort),
  ]);

  for (let port = DB_PORT_MIN; port <= DB_PORT_MAX; port++) {
    if (!taken.has(port)) {
      return port;
    }
  }

  throw new Error("No free host ports available on this server node");
}

export async function GET(request: Request) {
  try {
    const { session, error: authError } = await requireSession();
    if (authError) return authError;

    if (new URL(request.url).searchParams.has("project-link-options")) {
      const databases = await db.databaseInstance.findMany({
        where: {
          engine: "POSTGRES",
          ...(session.user.role === UserRole.ADMIN ? {} : { userId: session.user.id }),
        },
        select: { id: true, name: true, engine: true, status: true, nodeId: true },
        orderBy: { createdAt: "desc" },
      });

      return NextResponse.json({ databases });
    }

    const instances = await db.databaseInstance.findMany({
      where: { userId: session.user.id },
      include: {
        node: {
          select: {
            id: true,
            name: true,
            tailscaleIp: true,
            status: true,
          },
        },
      },
      orderBy: { createdAt: "desc" },
    });

    const databases = instances.map((instance) =>
      formatDatabaseInstance({
        db: instance,
        node: instance.node,
        reveal: false,
      })
    );

    return NextResponse.json({ databases });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to fetch databases";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const { session, error: authError } = await requireSession();
    if (authError) return authError;

    const isDemo = session.user.role === "DEMO";

    if (isDemo) {
      const existingCount = await db.databaseInstance.count({
        where: { userId: session.user.id },
      });
      if (existingCount >= 1) {
        return NextResponse.json(
          { error: "Demo accounts are limited to 1 managed database instance." },
          { status: 403 }
        );
      }
    }

    const rawBody = await request.json().catch(() => null);
    const parsed = CreateDatabaseRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: "Invalid database request",
          details: parsed.error.flatten(),
        },
        { status: 400 }
      );
    }

    if (parsed.data.engine !== "POSTGRES") {
      return NextResponse.json(
        { error: "MongoDB database creation is not available in v1. Only PostgreSQL is supported." },
        { status: 400 }
      );
    }

    const { name, engine, nodeId, workspaceId, dbName: requestedDbName } = parsed.data;

    const node = await db.serverNode.findFirst({
      where:{id:nodeId}
    });

    if (!node) {
      return NextResponse.json(
        { error: "Server node not found" },
        { status: 404 }
      );
    }

    const workspace = workspaceId
      ? await db.workspace.findFirst({
          where: { id: workspaceId, userId: session.user.id },
          select: { id: true, nodeId: true, networkName: true },
        })
      : null;
    if (workspaceId && !workspace) {
      return NextResponse.json({ error: "Workspace not found" }, { status: 404 });
    }
    if (workspace && workspace.nodeId !== node.id) {
      return NextResponse.json(
        { error: "Database and workspace must use the same server node" },
        { status: 400 }
      );
    }

    if (node.status === "OFFLINE") {
      return NextResponse.json(
        { error: "Target server node is currently offline" },
        { status: 400 }
      );
    }

    const hostPort = await allocateFreeDatabasePort(node.id);
    const dbName = requestedDbName ?? name.replace(/-/g, "_");
    const dbUser = `olivia_${crypto.randomBytes(4).toString("hex")}`;
    const plainPassword = crypto.randomBytes(24).toString("base64url");
    const encryptedPassword = encryptSecret(plainPassword);

    const created = await db.databaseInstance.create({
      data: {
        name,
        engine,
        status: "PROVISIONING",
        dbName,
        dbUser,
        encryptedPassword,
        hostPort,
        volumeName: "pending",
        userId: session.user.id,
        nodeId: node.id,
        ...(workspace ? { workspaceId: workspace.id } : {}),
      },
    });

    const volumeName = `olivia-vol-${created.id}`;
    await db.databaseInstance.update({
      where: { id: created.id },
      data: { volumeName },
    });

    const agentPayload: ProvisionDatabaseAgentPayload = {
      instanceId: created.id,
      engine,
      hostPort,
      dbName,
      dbUser,
      password: plainPassword,
      isDemo,
    };

    const agentSecret = decryptSecret(node.agentSecret);
    const agentUrl = `http://${node.tailscaleIp}:${node.agentPort}/databases/provision`;

    let agentResponse: Response;
    try {
      agentResponse = await fetch(agentUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-agent-secret": agentSecret,
        },
        body: JSON.stringify(agentPayload),
        signal: AbortSignal.timeout(125_000),
      });
    } catch (fetchErr) {
      await db.databaseInstance.delete({ where: { id: created.id } }).catch(() => {});
      const message =
        fetchErr instanceof Error ? fetchErr.message : "Agent unreachable";
      return NextResponse.json(
        { error: `Failed to reach host agent: ${message}` },
        { status: 502 }
      );
    }

    if (!agentResponse.ok) {
      await db.databaseInstance.delete({ where: { id: created.id } }).catch(() => {});
      const errBody = await agentResponse.json().catch(() => ({}));
      return NextResponse.json(
        {
          error:
            typeof errBody?.error === "string"
              ? errBody.error
              : `Agent returned HTTP ${agentResponse.status}`,
        },
        { status: 502 }
      );
    }

    const agentJson = await agentResponse.json().catch(() => null);
    const parsedAgent = ProvisionDatabaseAgentResponseSchema.safeParse(agentJson);
    if (!parsedAgent.success) {
      await db.databaseInstance.delete({ where: { id: created.id } }).catch(() => {});
      return NextResponse.json(
        { error: "Invalid response payload from host agent" },
        { status: 502 }
      );
    }

    const updated = await db.databaseInstance.update({
      where: { id: created.id },
      data: {
        containerId: parsedAgent.data.containerId,
        volumeName: parsedAgent.data.volumeName,
        status: "RUNNING",
      },
      include: {
        node: {
          select: {
            name: true,
            tailscaleIp: true,
          },
        },
      },
    });

    if (workspace && updated.containerId) {
      await attachContainerToNetworkOnNode(node, {
        networkName: workspace.networkName,
        containerId: updated.containerId,
      });
    }

    return NextResponse.json(
      {
        database: formatDatabaseInstance({
          db: updated,
          node: updated.node,
          plainPassword,
          reveal: false,
        }),
      },
      { status: 201 }
    );
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to provision database";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}