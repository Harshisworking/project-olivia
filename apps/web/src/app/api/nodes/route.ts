import { z } from "zod";
import { UserRole } from "@prisma/client";
import { checkNodeHealth } from "@/lib/agent-client";
import { requireSession } from "@/lib/auth-guard";
import { encryptSecret } from "@/lib/crypto";
import { db } from "@/lib/db";

const createNodeSchema = z.object({
  name: z.string().min(1),
  tailscaleIp: z.string().min(1),
  agentPort: z.number().int().min(1).max(65535).optional().default(9876),
  agentSecret: z.string().min(1),
});

const safeNodeSelect = {
  id: true,
  name: true,
  tailscaleIp: true,
  agentPort: true,
  status: true,
  lastSeenAt: true,
  userId: true,
  createdAt: true,
  updatedAt: true,
} as const;

export async function GET(): Promise<Response> {
  const { session, error } = await requireSession();
  if (error) return error;

  const isAdmin = session.user.role === UserRole.ADMIN;
  const nodes = await db.serverNode.findMany();
  const checkedAt = new Date();

  const updatedNodes = await Promise.all(
    nodes.map(async (node) => {
      const health = await checkNodeHealth(node);
      const effectiveStatus = health?.status ?? "OFFLINE";

      const updated = await db.serverNode.update({
        where: { id: node.id },
        data: {
          status: effectiveStatus,
          ...(health ? { lastSeenAt: checkedAt } : {}),
        },
        select: safeNodeSelect,
      });

      return {
        ...updated,
        tailscaleIp: isAdmin ? updated.tailscaleIp : "managed-node",
        health,
      };
    })
  );

  return Response.json(updatedNodes);
}

export async function POST(request: Request): Promise<Response> {
  const { session, error } = await requireSession({ requireAdmin: true });
  if (error) return error;

  const parsed = createNodeSchema.safeParse(
    await request.json().catch(() => undefined)
  );
  if (!parsed.success) {
    return Response.json(
      { error: "Invalid node payload", details: parsed.error.issues },
      { status: 400 }
    );
  }

  const node = await db.serverNode.create({
    data: {
      ...parsed.data,
      userId: session.user.id,
      agentSecret: encryptSecret(parsed.data.agentSecret),
    },
    select: safeNodeSelect,
  });

  return Response.json(node, { status: 201 });
}