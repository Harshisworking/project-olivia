import { UserRole } from "@prisma/client";
import { requireSession } from "@/lib/auth-guard";
import { decryptSecret } from "@/lib/crypto";
import { db } from "@/lib/db";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: RouteContext): Promise<Response> {
  const { session, error } = await requireSession();
  if (error) return error;

  const { id } = await params;
  const deployment = await db.deployment.findUnique({
    where: { id },
    include: {
      project: {
        include: { node: true },
      },
    },
  });
  if (!deployment) {
    return Response.json({ error: "Deployment not found" }, { status: 404 });
  }

  if (
    session.user.role !== UserRole.ADMIN &&
    deployment.project.userId !== session.user.id
  ) {
    return Response.json({ error: "Deployment not found" }, { status: 404 });
  }

  const agentSecret = decryptSecret(deployment.project.node.agentSecret);
  let agentResponse: Response;
  try {
    agentResponse = await fetch(
      `http://${deployment.project.node.tailscaleIp}:${deployment.project.node.agentPort}/deployments/${encodeURIComponent(id)}/logs`,
      {
        headers: {
          "x-agent-secret": agentSecret,
          Authorization: `Bearer ${agentSecret}`,
        },
      },
    );
  } catch {
    return Response.json({ error: "Could not connect to deployment agent" }, { status: 502 });
  }

  if (!agentResponse.ok || !agentResponse.body) {
    return Response.json(
      { error: "Deployment agent log stream is unavailable" },
      { status: agentResponse.ok ? 502 : agentResponse.status },
    );
  }

  return new Response(agentResponse.body, {
    status: 200,
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache",
      connection: "keep-alive",
    },
  });
}
