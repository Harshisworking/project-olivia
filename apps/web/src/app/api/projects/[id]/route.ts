import { UserRole } from "@prisma/client";
import {
  ProjectConfigFields,
  ProjectDatabaseLinksSchema,
} from "@olivia/shared";
import { z } from "zod";
import { controlAgentContainer, getAgentContainerStatus } from "@/lib/agent-client";
import { requireSession } from "@/lib/auth-guard";
import { encryptSecret } from "@/lib/crypto";
import { db } from "@/lib/db";

type RouteContext = { params: Promise<{ id: string }> };

const updateProjectSchema = z.object({
  ...ProjectConfigFields,
  databaseLinks: ProjectDatabaseLinksSchema.optional(),
  envVars: z
    .array(
      z.object({
        key: z.string().trim().toUpperCase().regex(/^[A-Z_][A-Z0-9_]*$/),
        value: z.string().optional(),
      }),
    )
    .superRefine((envVars, context) => {
      const keys = new Set<string>();
      for (const [index, envVar] of envVars.entries()) {
        if (keys.has(envVar.key)) {
          context.addIssue({
            code: z.ZodIssueCode.custom,
            path: [index, "key"],
            message: "Environment variable keys must be unique",
          });
        }
        keys.add(envVar.key);
      }
    })
    .optional(),
});

export async function GET(
  _request: Request,
  { params }: RouteContext,
): Promise<Response> {
  const { session, error } = await requireSession();
  if (error) return error;

  const { id } = await params;
  const isAdmin = session.user.role === UserRole.ADMIN;

  const project = await db.project.findFirst({
    where: {
      id,
      ...(isAdmin ? {} : { userId: session.user.id }),
    },
    include: {
      node: {
        select: {
          id: true,
          name: true,
          tailscaleIp: true,
          status: true,
          agentPort: true,
          agentSecret: true,
        },
      },
      deployments: {
        select: {
          id: true,
          status: true,
          commitSha: true,
          errorMsg: true,
          startedAt: true,
          finishedAt: true,
          buildLogs: true,
        },
        orderBy: { startedAt: "desc" },
        take: 20,
      },
      envVars: { select: { id: true, key: true, createdAt: true } },
      databaseLinks: {
        include: {
          database: {
            select: { id: true, name: true, engine: true, status: true, nodeId: true },
          },
        },
      },
    },
  });

  if (!project) {
    return Response.json({ error: "Project not found" }, { status: 404 });
  }

  const containerStatus = project.containerId
    ? await getAgentContainerStatus(project.node, project.containerId)
    : { status: "not_deployed" as const, running: false };
  const node = project.node;

  return Response.json({
    ...project,
    deployments: project.deployments.map(({ errorMsg, ...deployment }) => ({
      ...deployment,
      branch: project.branch,
      errorMessage: errorMsg,
    })),
    containerStatus,
    node: {
      id: node.id,
      name: node.name,
      tailscaleIp: isAdmin ? node.tailscaleIp : "managed-node",
      status: node.status,
    },
  });
}

export async function PATCH(
  request: Request,
  { params }: RouteContext,
): Promise<Response> {
  const { session, error } = await requireSession();
  if (error) return error;

  const parsed = updateProjectSchema.safeParse(await request.json().catch(() => undefined));
  if (!parsed.success) {
    return Response.json(
      { error: "Invalid project payload", details: parsed.error.issues },
      { status: 400 },
    );
  }

  const { id } = await params;
  const isAdmin = session.user.role === UserRole.ADMIN;
  const project = await db.project.findFirst({
    where: { id, ...(isAdmin ? {} : { userId: session.user.id }) },
    select: { id: true, nodeId: true },
  });
  if (!project) {
    return Response.json({ error: "Project not found" }, { status: 404 });
  }

  const { repoUrl, branch, autoDeploy, watchPaths, databaseLinks, envVars } = parsed.data;

  if (
    repoUrl !== undefined ||
    branch !== undefined ||
    autoDeploy !== undefined ||
    watchPaths !== undefined
  ) {
    await db.project.update({
      where: { id: project.id },
      data: {
        ...(repoUrl !== undefined ? { repoUrl } : {}),
        ...(branch !== undefined ? { branch } : {}),
        ...(autoDeploy !== undefined ? { autoDeploy } : {}),
        ...(watchPaths !== undefined ? { watchPaths } : {}),
      },
    });
  }

  if (databaseLinks !== undefined) {
    const databases = databaseLinks.length === 0
      ? []
      : await db.databaseInstance.findMany({
          where: {
            id: { in: databaseLinks.map(({ databaseId }) => databaseId) },
            ...(isAdmin ? {} : { userId: session.user.id }),
          },
          select: { id: true, engine: true, nodeId: true },
        });
    if (
      databases.length !== databaseLinks.length ||
      databases.some((database) => database.nodeId !== project.nodeId || database.engine !== "POSTGRES")
    ) {
      return Response.json(
        { error: "Every linked database must be a PostgreSQL database on this node that you can access." },
        { status: 400 },
      );
    }

    await db.$transaction(async (transaction) => {
      await transaction.projectDatabase.deleteMany({ where: { projectId: project.id } });
      if (databaseLinks.length > 0) {
        await transaction.projectDatabase.createMany({
          data: databaseLinks.map(({ databaseId, envKey }) => ({
            projectId: project.id,
            databaseId,
            envKey,
          })),
        });
      }
    });
  }

  if (envVars !== undefined) {
    const missingValueKeys: string[] = [];
    await db.$transaction(async (transaction) => {
      const currentVars = await transaction.envVar.findMany({
        where: { projectId: project.id },
        select: { id: true, key: true, value: true },
      });
      const currentVarsByNormalizedKey = new Map<string, (typeof currentVars)[number]>();
      for (const currentVar of currentVars) {
        const normalizedKey = currentVar.key.trim().toUpperCase();
        if (!currentVarsByNormalizedKey.has(normalizedKey)) {
          currentVarsByNormalizedKey.set(normalizedKey, currentVar);
        }
      }
      const retainedIds = new Set<string>();

      for (const envVar of envVars) {
        const existingVar = currentVarsByNormalizedKey.get(envVar.key);
        if (existingVar) retainedIds.add(existingVar.id);
        if (!existingVar && !envVar.value) {
          missingValueKeys.push(envVar.key);
        }
      }
      if (missingValueKeys.length > 0) return;

      await transaction.envVar.deleteMany({
        where: { projectId: project.id, id: { notIn: [...retainedIds] } },
      });

      for (const envVar of envVars) {
        const existingVar = currentVarsByNormalizedKey.get(envVar.key);
        if (existingVar) {
          if (existingVar.key !== envVar.key) {
            await transaction.envVar.update({
              where: { id: existingVar.id },
              data: {
                key: envVar.key,
                ...(envVar.value ? { value: encryptSecret(envVar.value) } : {}),
              },
            });
          } else if (envVar.value) {
            const encryptedValue = encryptSecret(envVar.value);
            await transaction.envVar.upsert({
              where: { projectId_key: { projectId: project.id, key: envVar.key } },
              create: {
                projectId: project.id,
                key: envVar.key,
                value: encryptedValue,
              },
              update: { value: encryptedValue },
            });
          }
        } else if (envVar.value) {
          const encryptedValue = encryptSecret(envVar.value);
          await transaction.envVar.upsert({
            where: { projectId_key: { projectId: project.id, key: envVar.key } },
            create: { projectId: project.id, key: envVar.key, value: encryptedValue },
            update: { value: encryptedValue },
          });
        }
      }
    });

    if (missingValueKeys.length > 0) {
      return Response.json(
        { error: `A value is required for new environment variables: ${missingValueKeys.join(", ")}` },
        { status: 400 },
      );
    }
  }

  const updatedProject = await db.project.findUnique({
    where: { id: project.id },
    include: {
      envVars: { select: { id: true, key: true, createdAt: true } },
      databaseLinks: {
        include: {
          database: {
            select: { id: true, name: true, engine: true, status: true, nodeId: true },
          },
        },
      },
    },
  });

  return Response.json(updatedProject);
}

export async function DELETE(
  request: Request,
  { params }: RouteContext,
): Promise<Response> {
  const { session, error } = await requireSession();
  if (error) return error;

  const { id } = await params;
  const force = new URL(request.url).searchParams.get("force") === "true";
  const isAdmin = session.user.role === UserRole.ADMIN;

  const project = await db.project.findFirst({
    where: {
      id,
      ...(isAdmin ? {} : { userId: session.user.id }),
    },
    include: { node: true },
  });

  if (!project) {
    return Response.json({ error: "Project not found" }, { status: 404 });
  }

  if (project.containerId) {
    try {
      await controlAgentContainer(project.node, project.containerId, "delete", project.subdomain);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!force && !message.includes("No such container")) {
        return Response.json({ error: message }, { status: 502 });
      }
    }
  }

  await db.$transaction([
    db.deployment.deleteMany({ where: { projectId: id } }),
    db.envVar.deleteMany({ where: { projectId: id } }),
    db.project.delete({ where: { id } }),
  ]);

  return Response.json({ deleted: true, id });
}
