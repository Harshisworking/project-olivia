import { UserRole } from "@prisma/client";
import { auth } from "@/auth";
import { getAgentContainerStatus } from "@/lib/agent-client";
import { db } from "@/lib/db";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import ProjectDetailClient, { type ProjectDetails } from "./project-detail-client";

async function ProjectDetailContent({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const session = await auth();
  if (!session?.user?.id) redirect("/login");

  const isAdmin = session.user.role === UserRole.ADMIN;
  const project = await db.project.findFirst({
    where: {
      id,
      ...(isAdmin ? {} : { userId: session.user.id }),
    },
    include: {
      node: true,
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
      workspace: { select: { id: true } },
      databaseLinks: {
        include: {
          database: {
            select: { id: true, name: true, engine: true, status: true, nodeId: true },
          },
        },
      },
    },
  });
  if (!project) notFound();

  const containerStatus = project.containerId
    ? await getAgentContainerStatus(project.node, project.containerId)
    : { status: "not_deployed" as const, running: false };

  const { node, workspace, ...projectData } = project;
  const initialProject: ProjectDetails = {
    ...projectData,
    workspaceId: workspace?.id ?? null,
    node: {
      id: node.id,
      name: node.name,
      tailscaleIp: isAdmin ? node.tailscaleIp : "managed-node",
      status: node.status,
    },
    deployments: project.deployments.map(({ errorMsg, ...deployment }) => ({
      ...deployment,
      branch: project.branch,
      errorMessage: errorMsg,
      startedAt: deployment.startedAt.toISOString(),
      finishedAt: deployment.finishedAt?.toISOString() ?? null,
    })),
    envVars: project.envVars.map((envVar) => ({
      ...envVar,
      createdAt: envVar.createdAt.toISOString(),
    })),
    containerStatus,
  };

  return (
    <ProjectDetailClient
      key={`${id}:${containerStatus.status}:${containerStatus.running}`}
      projectId={id}
      initialProject={initialProject}
    />
  );
}

export default function ProjectDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  return (
    <Suspense
      fallback={
        <div className="min-h-64 flex items-center justify-center text-sm text-zinc-400">
          Loading project...
        </div>
      }
    >
      <ProjectDetailContent params={params} />
    </Suspense>
  );
}
