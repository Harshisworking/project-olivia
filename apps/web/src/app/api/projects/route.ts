import { UserRole } from "@prisma/client";
import { DeployRequest } from "@olivia/shared";
import { triggerAgentDeploy } from "@/lib/agent-client";
import { requireSession } from "@/lib/auth-guard";
import { decryptSecret } from "@/lib/crypto";
import { db } from "@/lib/db";
import { getInstallationToken } from "@/lib/github"; // <-- update path/name if different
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
      workspace: true,
      envVars: true,
      databaseLinks: {
        include: { database: true },
      },
      outgoingLinks: {
        include: {
          targetProject: {
            select: {
              slug: true,
              dnsName: true,
              containerPort: true,
            },
          },
        },
      },
    },
  });

  if (!project) {
    return Response.json({ error: "Project not found" }, { status: 404 });
  }

  // Decrypt env vars BEFORE creating the Deployment row so a bad secret never leaves a stuck QUEUED row
  let envVars: Record<string, string>;
  try {
    envVars = Object.fromEntries(
      project.envVars.map(({ key, value }) => [key, decryptSecret(value)]),
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return Response.json(
      { error: `Failed to decrypt environment variables: ${message}` },
      { status: 500 },
    );
  }

  // Inject inter-service DNS links from Workspace ServiceLinks
  for (const link of project.outgoingLinks) {
    const targetDns = link.targetProject.dnsName ?? link.targetProject.slug;
    envVars[link.envKey] =
      `${link.protocol}://${targetDns}:${link.targetProject.containerPort}`;
  }

  // Look up the project owner's GitHub App installation and mint a short-lived clone token
  const installation = await db.gitHubInstallation.findFirst({
    where: { userId: project.userId },
    select: { installationId: true },
  });

  const githubToken = installation
    ? (await getInstallationToken(installation.installationId)).token
    : undefined;

  // Check active deployment + create atomically to prevent double-click races
  const deployment = await db.$transaction(async (tx) => {
    const active = await tx.deployment.findFirst({
      where: {
        projectId: project.id,
        status: { in: ["QUEUED", "BUILDING"] },
      },
      select: { id: true },
    });

    if (active) return null;

    return tx.deployment.create({
      data: { projectId: project.id, status: "QUEUED" },
    });
  });

  if (!deployment) {
    return Response.json(
      { error: "A deployment is already in progress for this project" },
      { status: 409 },
    );
  }

  let dbNetworkName: string;
  try {
    dbNetworkName = await attachProjectDatabaseLinks({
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

  // Prefer Workspace bridge network if the project belongs to a Workspace
  const networkName = project.workspace?.networkName ?? dbNetworkName;
  const networkAlias = project.workspace
    ? (project.dnsName ?? project.slug)
    : undefined;

  const callbackUrl = getCallbackUrl(deployment.id);
  if (!callbackUrl) {
    const message = `callbackUrl could not be built for deployment id: ${deployment.id}`;
    await db.deployment.update({
      where: { id: deployment.id },
      data: { status: "FAILED", errorMsg: message, finishedAt: new Date() },
    });
    return Response.json(
      { error: message, deploymentId: deployment.id },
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
    ...(networkAlias ? { networkAlias } : {}),
    ...(githubToken ? { githubToken } : {}),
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
    const isConflict = message.includes("HTTP 409");
    return Response.json(
      { error: message, deploymentId: deployment.id },
      { status: isConflict ? 409 : 502 },
    );
  }

  return Response.json({ deployment }, { status: 202 });
}
