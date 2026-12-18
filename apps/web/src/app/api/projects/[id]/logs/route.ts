import { NextRequest } from "next/server";
import { requireSession } from "@/lib/auth-guard";
import { decryptSecret } from "@/lib/crypto";
import { db } from "@/lib/db";


export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireSession();
  const user = auth.session?.user;
  if (!user) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;

  const project = await db.project.findFirst({
    where: {
      id,
      ...(user.role === "ADMIN" ? {} : { userId: user.id }),
    },
    include: {
      node: true,
    },
  });

  if (!project) {
    return Response.json({ error: "Project not found" }, { status: 404 });
  }

  if (!project.containerId) {
    return Response.json(
      { error: "Project has no active container" },
      { status: 400 }
    );
  }

  try {
    const agentUrl = `http://${project.node.tailscaleIp}:${project.node.agentPort}/containers/${encodeURIComponent(project.containerId)}/logs`;

    const upstream = await fetch(agentUrl, {
      headers: {
        "x-agent-secret": decryptSecret(project.node.agentSecret),
      },
      signal: request.signal,
      cache: "no-store",
    });

    if (!upstream.ok || !upstream.body) {
      const errorText = await upstream.text().catch(() => "");
      return Response.json(
        { error: errorText || "Failed to connect to container log stream" },
        { status: upstream.status || 502 }
      );
    }

    return new Response(upstream.body, {
      status: 200,
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      },
    });
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      return new Response(null, { status: 499 });
    }
    return Response.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to stream container logs",
      },
      { status: 502 }
    );
  }
}