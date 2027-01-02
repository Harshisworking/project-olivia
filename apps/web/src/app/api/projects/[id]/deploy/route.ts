import { UserRole } from "@prisma/client";
import { requireSession } from "@/lib/auth-guard";
import { db } from "@/lib/db";
import { triggerProjectDeploy } from "@/lib/deploy";

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { session, error } = await requireSession();
  if (error) return error;

  const { id } = await params;
  const isAdmin = session.user.role === UserRole.ADMIN;

  // Ownership check: only admins can deploy other users' projects
  const project = await db.project.findFirst({
    where: {
      id,
      ...(isAdmin ? {} : { userId: session.user.id }),
    },
    select: { id: true },
  });

  if (!project) {
    return Response.json({ error: "Project not found" }, { status: 404 });
  }

  const result = await triggerProjectDeploy(project.id);

  if (!result.ok) {
    return Response.json(
      { error: result.error, deploymentId: result.deploymentId },
      { status: result.status },
    );
  }

  return Response.json({ deployment: result.deployment }, { status: 202 });
}
