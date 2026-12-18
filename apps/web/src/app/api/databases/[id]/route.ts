import { NextResponse } from "next/server";
import { ContainerControlRequestSchema } from "@olivia/shared";
import { db } from "@/lib/db";
import { requireSession } from "@/lib/auth-guard";
import { decryptSecret } from "@/lib/crypto";
import { formatDatabaseInstance } from "@/lib/database-uri";

type RouteContext = {
  params: Promise<{ id: string }>;
};

async function getOwnedDatabase(id: string, userId: string, isAdmin: boolean) {
  return db.databaseInstance.findFirst({
    where: isAdmin ? { id } : { id, userId },
    include: {
      node: {
        select: {
          id: true,
          name: true,
          tailscaleIp: true,
          agentPort: true,
          agentSecret: true,
          status: true,
        },
      },
    },
  });
}

export async function GET(request: Request, context: RouteContext) {
  try {
    const { session, error: authError } = await requireSession();
    if (authError) return authError;

    const { id } = await context.params;
    const reveal = new URL(request.url).searchParams.get("reveal") === "true";

    const instance = await getOwnedDatabase(
      id,
      session.user.id,
      session.user.role === "ADMIN"
    );

    if (!instance) {
      return NextResponse.json(
        { error: "Database instance not found" },
        { status: 404 }
      );
    }

    const plainPassword = reveal
      ? decryptSecret(instance.encryptedPassword)
      : undefined;

    return NextResponse.json({
      database: formatDatabaseInstance({
        db: instance,
        node: instance.node,
        plainPassword,
        reveal,
      }),
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to fetch database";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(request: Request, context: RouteContext) {
  try {
    const { session, error: authError } = await requireSession();
    if (authError) return authError;

    const { id } = await context.params;

    const rawBody = await request.json().catch(() => null);
    const parsed = ContainerControlRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid action. Expected start, stop, or restart." },
        { status: 400 }
      );
    }

    const instance = await getOwnedDatabase(
      id,
      session.user.id,
      session.user.role === "ADMIN"
    );

    if (!instance) {
      return NextResponse.json(
        { error: "Database instance not found" },
        { status: 404 }
      );
    }

    if (!instance.containerId) {
      return NextResponse.json(
        { error: "Database container has not been provisioned yet" },
        { status: 400 }
      );
    }

    const agentSecret = decryptSecret(instance.node.agentSecret);
    const agentUrl = `http://${instance.node.tailscaleIp}:${instance.node.agentPort}/containers/${instance.containerId}`;

    const agentRes = await fetch(agentUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-agent-secret": agentSecret,
      },
      body: JSON.stringify({ action: parsed.data.action }),
      signal: AbortSignal.timeout(30_000),
    });

    if (!agentRes.ok) {
      const errBody = await agentRes.json().catch(() => ({}));
      return NextResponse.json(
        {
          error:
            typeof errBody?.error === "string"
              ? errBody.error
              : `Failed to ${parsed.data.action} database container`,
        },
        { status: 502 }
      );
    }

    const nextStatus = parsed.data.action === "stop" ? "STOPPED" : "RUNNING";
    const updated = await db.databaseInstance.update({
      where: { id: instance.id },
      data: { status: nextStatus },
      include: {
        node: {
          select: {
            name: true,
            tailscaleIp: true,
          },
        },
      },
    });

    return NextResponse.json({
      database: formatDatabaseInstance({
        db: updated,
        node: updated.node,
        reveal: false,
      }),
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to control database";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(_request: Request, context: RouteContext) {
  try {
    const { session, error: authError } = await requireSession();
    if (authError) return authError;

    const { id } = await context.params;

    const instance = await getOwnedDatabase(
      id,
      session.user.id,
      session.user.role === "ADMIN"
    );

    if (!instance) {
      return NextResponse.json(
        { error: "Database instance not found" },
        { status: 404 }
      );
    }

    const agentSecret = decryptSecret(instance.node.agentSecret);
    const baseAgentUrl = `http://${instance.node.tailscaleIp}:${instance.node.agentPort}`;

    if (instance.containerId) {
      await fetch(`${baseAgentUrl}/containers/${instance.containerId}`, {
        method: "DELETE",
        headers: { "x-agent-secret": agentSecret },
        signal: AbortSignal.timeout(20_000),
      }).catch(() => {});
    }

    if (instance.volumeName && instance.volumeName.startsWith("olivia-vol-")) {
      await fetch(
        `${baseAgentUrl}/volumes/${encodeURIComponent(instance.volumeName)}`,
        {
          method: "DELETE",
          headers: { "x-agent-secret": agentSecret },
          signal: AbortSignal.timeout(20_000),
        }
      ).catch(() => {});
    }

    await db.databaseInstance.delete({ where: { id: instance.id } });

    return NextResponse.json({ ok: true, id: instance.id });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to delete database";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}