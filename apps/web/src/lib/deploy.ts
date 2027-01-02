import { DeployRequest } from "@olivia/shared";
import { triggerAgentDeploy } from "@/lib/agent-client";
import { decryptSecret } from "@/lib/crypto";
import { db } from "@/lib/db";
import { getInstallationToken } from "@/lib/github";
import { attachProjectDatabaseLinks } from "@/lib/project-database-links";
import { getCallbackUrl } from "@/lib/url";

export type TriggerDeployResult =
  | { ok: true; deployment: { id: string; status: string } }
  | { ok: false; status: number; error: string; deploymentId?: string };

export async function triggerProjectDeploy(
  projectId: string,
): Promise<TriggerDeployResult> {
  const callbackBaseUrl = process.env.NEXT_PUBLIC_APP_URL;
  if (!callbackBaseUrl || !getCallbackUrl("validation")) {
    return {
      ok: false,
      status: 500,
      error: "NEXT_PUBLIC_APP_URL must be a valid URL",
    };
  }

  const project = await db.project.findUnique({
    where: { id: projectId },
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
    return { ok: false, status: 404, error: "Project not found" };
  }

  // Decrypt env vars BEFORE creating the Deployment row so a bad secret never leaves a stuck QUEUED row
  let envVars: Record<string, string>;
  try {
    envVars = Object.fromEntries(
      project.envVars.map(({ key, value }) => [key, decryptSecret(value)]),
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      status: 500,
      error: `Failed to decrypt environment variables: ${message}`,
    };
  }

  // Inject inter-service DNS links from Workspace ServiceLinks
  for (const link of project.outgoingLinks) {
    const targetDns = link.targetProject.dnsName ?? link.targetProject.slug;
    envVars[link.envKey] =
      `${link.protocol}://${targetDns}:${link.targetProject.containerPort}`;
  }

  // Mint a short-lived clone token from the owner's GitHub App installation
  let gitToken: string | undefined;
  try {
    // Pick the installation for the account that owns the repo
    const repoOwner = new URL(project.repoUrl).pathname.split("/")[1];
    const installation = await db.gitHubInstallation.findFirst({
      where: {
        userId: project.userId,
        accountLogin: { equals: repoOwner, mode: "insensitive" },
      },
      select: { installationId: true },
    });
    gitToken = installation
      ? (await getInstallationToken(installation.installationId)).token
      : undefined;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      status: 502,
      error: `Failed to get GitHub token: ${message}`,
    };
  }

  // Check active deployment + create atomically to prevent double-click races
  const deployment = await db.$transaction(async (tx) => {
    const active = await tx.deployment.findFirst({
      where: {
        projectId: project.id,
        status: { in: ["QUEUED", "BUILDING", "DEPLOYING"] },
      },
      select: { id: true },
    });

    if (active) return null;

    return tx.deployment.create({
      data: { projectId: project.id, status: "QUEUED" },
    });
  });

  if (!deployment) {
    return {
      ok: false,
      status: 409,
      error: "A deployment is already in progress for this project",
    };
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
    return {
      ok: false,
      status: 502,
      error: message,
      deploymentId: deployment.id,
    };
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
    return {
      ok: false,
      status: 500,
      error: message,
      deploymentId: deployment.id,
    };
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
    githubToken: gitToken,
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
    return {
      ok: false,
      status: message.includes("HTTP 409") ? 409 : 502,
      error: message,
      deploymentId: deployment.id,
    };
  }

  return { ok: true, deployment };
}
