import { randomUUID } from "node:crypto";
import { UserRole } from "@prisma/client";
import { ProjectDatabaseLinksSchema, type DeployRequest } from "@olivia/shared";
import { z } from "zod";
import { requireSession, ROLE_PROJECT_LIMITS } from "@/lib/auth-guard";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { db } from "@/lib/db";
import { triggerAgentDeploy } from "@/lib/agent-client";
import { attachProjectDatabaseLinks } from "@/lib/project-database-links";
import { getCallbackUrl } from "@/lib/url";

const createProjectSchema = z.object({
  name: z.string().min(1),
  repoUrl: z.string().url(),
  branch: z.string().min(1).optional().default("main"),
  subpath: z.string().optional(),
  subdomain: z.string().min(1),
  containerPort: z.number().int().min(1).max(65535).optional().default(3000),
  nodeId: z.string().min(1),
  workspaceId: z.string().min(1).optional(),
  dnsName: z.string().trim().min(1).max(63).regex(/^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/).optional(),
  envVars: z.record(z.string(), z.string()).optional().default({}),
  databaseLinks: ProjectDatabaseLinksSchema.optional().default([]),
}).superRefine((input, context) => {
  if (Boolean(input.workspaceId) !== Boolean(input.dnsName)) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["workspaceId"],
      message: "Workspace projects require an internal DNS name.",
    });
  }
});

function createProjectSlug(name: string): string {
  const base = name.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "project";
  return `${base}-${randomUUID().slice(0, 8)}`;
}

export async function GET(): Promise<Response> {
  const { session, error } = await requireSession();
  if (error) return error;

  const isAdmin = session.user.role === UserRole.ADMIN;

  const projects = await db.project.findMany({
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
      deployments: {
        orderBy: { startedAt: "desc" },
        take: 1,
      },
      databaseLinks: {
        include: {
          database: {
            select: { id: true, name: true, engine: true, status: true, nodeId: true },
          },
        },
      },
    },
  });

  return Response.json(
    projects.map(({ deployments, node, ...project }) => ({
      ...project,
      node: {
        ...node,
        tailscaleIp: isAdmin ? node.tailscaleIp : "managed-node",
      },
      latestDeployment: deployments[0] ?? null,
    })),
  );
}

export async function POST(request: Request): Promise<Response> {
  const { session, error } = await requireSession();
  if (error) return error;

  const parsed = createProjectSchema.safeParse(await request.json().catch(() => undefined));
  if (!parsed.success) {
    return Response.json(
      { error: "Invalid project payload", details: parsed.error.issues },
      { status: 400 },
    );
  }

  const currentCount = await db.project.count({
    where: { userId: session.user.id },
  });
  const maxProjects = ROLE_PROJECT_LIMITS[session.user.role];
  if (currentCount >= maxProjects) {
    return Response.json(
      { error: `Project limit reached (${maxProjects} max for ${session.user.role} accounts).` },
      { status: 403 },
    );
  }

  const input = parsed.data;
  const callbackBaseUrl = process.env.NEXT_PUBLIC_APP_URL;
  if (!callbackBaseUrl || !getCallbackUrl("validation")) {
    return Response.json({ error: "NEXT_PUBLIC_APP_URL must be a valid URL" }, { status: 500 });
  }

  const node = await db.serverNode.findUnique({ where: { id: input.nodeId } });
  if (!node) {
    return Response.json({ error: "Node not found" }, { status: 404 });
  }

  const workspace = input.workspaceId
    ? await db.workspace.findFirst({
        where: { id: input.workspaceId, userId: session.user.id },
        select: { id: true, nodeId: true, networkName: true },
      })
    : null;
  if (input.workspaceId && !workspace) {
    return Response.json({ error: "Workspace not found" }, { status: 404 });
  }
  if (workspace && workspace.nodeId !== input.nodeId) {
    return Response.json({ error: "Project and workspace must use the same server node." }, { status: 400 });
  }

  const linksAreValid = await validateDatabaseLinks({
    databaseLinks: input.databaseLinks,
    nodeId: input.nodeId,
    userId: session.user.id,
    isAdmin: session.user.role === UserRole.ADMIN,
  });
  if (!linksAreValid) {
    return Response.json(
      { error: "Every linked database must be a PostgreSQL database on this node that you can access." },
      { status: 400 },
    );
  }

  const encryptedEnvVars = Object.entries(input.envVars).map(([key, value]) => ({
    key,
    value: encryptSecret(value),
  }));
  const projectSlug = createProjectSlug(input.name);

  let created: Awaited<ReturnType<typeof createProjectAndDeployment>>;
  try {
    created = await createProjectAndDeployment({
      input,
      userId: session.user.id,
      projectSlug,
      encryptedEnvVars,
      databaseLinks: input.databaseLinks,
    });
  } catch (error) {
    if (error instanceof Error && error.message === "NO_AVAILABLE_HOST_PORT") {
      return Response.json({ error: "No available host ports on this node" }, { status: 409 });
    }
    throw error;
  }

  const callbackUrl = getCallbackUrl(created.deployment.id);
  if (!callbackUrl) {
    return Response.json({ error: "NEXT_PUBLIC_APP_URL must be a valid URL" }, { status: 500 });
  }

  const envVars = Object.fromEntries(
    encryptedEnvVars.map(({ key, value }) => [key, decryptSecret(value)]),
  );
  const deployPayload: DeployRequest = {
    deploymentId: created.deployment.id,
    projectSlug: created.project.slug,
    subdomain: created.project.subdomain,
    repoUrl: created.project.repoUrl,
    branch: created.project.branch,
    hostPort: created.project.hostPort,
    envVars,
    ...(workspace ? {
      networkName: workspace.networkName,
      networkAlias: created.project.dnsName ?? undefined,
    } : {}),
    mode: "FULL_BUILD",
    callbackUrl,
  };

  try {
    const networkName = await attachProjectDatabaseLinks({
      node,
      projectId: created.project.id,
      databaseLinks: created.databaseLinks,
      envVars,
    });
    if (created.databaseLinks.length > 0) deployPayload.networkName = networkName;
    await triggerAgentDeploy(node, deployPayload);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await db.deployment.update({
      where: { id: created.deployment.id },
      data: { status: "FAILED", errorMsg: message, finishedAt: new Date() },
    });
    return Response.json(
      { error: "Could not trigger agent deployment", deploymentId: created.deployment.id },
      { status: 502 },
    );
  }

  return Response.json(
    { project: created.project, deployment: created.deployment },
    { status: 201 },
  );
}

async function createProjectAndDeployment({
  input,
  userId,
  projectSlug,
  encryptedEnvVars,
  databaseLinks,
}: {
  input: z.infer<typeof createProjectSchema>;
  userId: string;
  projectSlug: string;
  encryptedEnvVars: Array<{ key: string; value: string }>;
  databaseLinks: z.infer<typeof ProjectDatabaseLinksSchema>;
}) {
  return db.$transaction(async (transaction) => {
    const existingPorts = await transaction.project.findMany({
      where: { nodeId: input.nodeId },
      select: { hostPort: true },
    });
    const usedPorts = new Set(existingPorts.map(({ hostPort }) => hostPort));
    let hostPort: number | undefined;
    for (let candidate = 19001; candidate <= 19999; candidate += 1) {
      if (!usedPorts.has(candidate)) {
        hostPort = candidate;
        break;
      }
    }
    if (hostPort === undefined) {
      throw new Error("NO_AVAILABLE_HOST_PORT");
    }

    const project = await transaction.project.create({
      data: {
        name: input.name,
        slug: projectSlug,
        repoUrl: input.repoUrl,
        branch: input.branch,
        subpath: input.subpath,
        subdomain: input.subdomain,
        hostPort,
        containerPort: input.containerPort,
        nodeId: input.nodeId,
        userId,
        ...(input.workspaceId ? { workspaceId: input.workspaceId } : {}),
        ...(input.dnsName ? { dnsName: input.dnsName } : {}),
        ...(encryptedEnvVars.length > 0 ? { envVars: { create: encryptedEnvVars } } : {}),
      },
    });
    if (databaseLinks.length > 0) {
      await transaction.projectDatabase.createMany({
        data: databaseLinks.map(({ databaseId, envKey }) => ({
          projectId: project.id,
          databaseId,
          envKey,
        })),
      });
    }
    const deployment = await transaction.deployment.create({
      data: { projectId: project.id, status: "QUEUED" },
    });
    const createdDatabaseLinks = await transaction.projectDatabase.findMany({
      where: { projectId: project.id },
      include: { database: true },
    });

    return { project, deployment, databaseLinks: createdDatabaseLinks };
  });
}

async function validateDatabaseLinks({
  databaseLinks,
  nodeId,
  userId,
  isAdmin,
}: {
  databaseLinks: z.infer<typeof ProjectDatabaseLinksSchema>;
  nodeId: string;
  userId: string;
  isAdmin: boolean;
}): Promise<boolean> {
  if (databaseLinks.length === 0) return true;

  const databases = await db.databaseInstance.findMany({
    where: {
      id: { in: databaseLinks.map(({ databaseId }) => databaseId) },
      ...(isAdmin ? {} : { userId }),
    },
    select: { id: true, engine: true, nodeId: true },
  });

  return databases.length === databaseLinks.length &&
    databases.every((database) => database.nodeId === nodeId && database.engine === "POSTGRES");
}