import { UserRole } from "@prisma/client";
import { ContainerControlRequestSchema, ContainerControlResponse } from "@olivia/shared";
import { controlAgentContainer } from "@/lib/agent-client";
import { requireSession } from "@/lib/auth-guard";
import { db } from "@/lib/db";

type RouteContext = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: RouteContext): Promise<Response> {
  const { session, error } = await requireSession();
  if (error) return error;

  let body: unknown;
  try {
    body = await request.json();
    if (!body) {
      return Response.json({ error: "Body not found" }, { status: 400 });
    }
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = ContainerControlRequestSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json({ error: "Invalid Schema of the data" }, { status: 400 });
  }

  const { id } = await params;
  const isAdmin = session.user.role === UserRole.ADMIN;

  const project = await db.project.findFirst({
    where: {
      id,
      ...(isAdmin ? {} : { userId: session.user.id }),
    },
    include: {
      node: true,
    },
  });

  if (!project) {
    return Response.json({ error: "Project not found" }, { status: 404 });
  }

  if (!project.containerId) {
    return Response.json({ error: "Project has no deployed container yet" }, { status: 400 });
  }

  try {
    await controlAgentContainer(project.node, project.containerId, parsed.data.action);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return Response.json({ error: message }, { status: 502 });
  }

  const payload: ContainerControlResponse = {
    ok: true,
    containerId: project.containerId,
    action: parsed.data.action,
  };

  return Response.json(payload, { status: 200 });
}