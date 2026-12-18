import { UserRole } from "@prisma/client";
import { DeployRequest } from "@olivia/shared";
import {
  triggerAgentDeploy,
} from "@/lib/agent-client";
import { requireSession } from "@/lib/auth-guard";
import { decryptSecret } from "@/lib/crypto";
import { db } from "@/lib/db";
import { attachProjectDatabaseLinks } from "@/lib/project-database-links";
import { getCallbackUrl } from "@/lib/url";

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { session, error } = await requireSession();
  if (error) return error;

  const callbackBaseUrl = process.env.NEXT_PUBLIC_APP_URL;
  if (!callbackBaseUrl || !getCallbackUrl("validation")) {
    return Response.json(
      { error: "NEXT_PUBLIC_APP_URL must be a valid URL" },
      { status: 500 },
    );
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
      envVars: true,
      databaseLinks: {
        include: { database: true },
      },
      deployments: {
        where: { status: { in: ["QUEUED", "BUILDING"] } },
        take: 1,
      },
    },
  });

  if (!project) {
    return Response.json({ error: "Project not found" }, { status: 404 });
  }

  if (project.deployments.length > 0) {
    return Response.json(
      { error: "A deployment is already in progress for this project" },
      { status: 409 },
    );
  }

  const deployment = await db.deployment.create({
    data: { projectId: project.id, status: "QUEUED" },
  });

  const envVars = Object.fromEntries(
    project.envVars.map(({ key, value }) => [key, decryptSecret(value)]),
  );

  let networkName: string;
  try {
    networkName = await attachProjectDatabaseLinks({
      node: project.node,
      projectId: project.id,
      databaseLinks: project.databaseLinks,
      envVars,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await db.deployment.update({
      where: { id: deployment.id },
      data: { status: "FAILED", errorMsg: message, finishedAt: new Date() },
    });
    return Response.json(
      { error: message, deploymentId: deployment.id },
      { status: 502 },
    );
  }

  const callbackUrl = getCallbackUrl(deployment.id);
  if (!callbackUrl) {
    return Response.json(
      { error: `callbackUrl not found on deployment id: ${deployment.id}` },
      { status: 500 },
    );
  }

  const deployPayload: DeployRequest = {
    deploymentId: deployment.id,
    projectSlug: project.slug,
    subdomain: project.subdomain,
    repoUrl: project.repoUrl,
    branch: project.branch,
    hostPort: project.hostPort,
    envVars,
    networkName,
    mode: "FULL_BUILD",
    callbackUrl,
  };

  try {
    await triggerAgentDeploy(project.node, deployPayload);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await db.deployment.update({
      where: { id: deployment.id },
      data: { status: "FAILED", errorMsg: message, finishedAt: new Date() },
    });
    return Response.json(
      { error: "Could not trigger agent deployment", deploymentId: deployment.id },
      { status: 502 },
    );
  }

  return Response.json({ deployment }, { status: 202 });
}
