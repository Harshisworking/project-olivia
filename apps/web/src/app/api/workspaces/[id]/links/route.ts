import { requireSession } from "@/lib/auth-guard";
import { db } from "@/lib/db";
import { CreateServiceLinkSchema } from "@olivia/shared";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(
  _req: Request,
  context: RouteContext
): Promise<Response> {
  const { session, error } = await requireSession();
  if (error) return error;

  const { id } = await context.params;

  try {
    const project = await db.project.findFirst({
      where: {
        id,
        userId: session.user.id,
      },
      select: { id: true },
    });

    if (!project) {
      return Response.json({ error: "Project not found" }, { status: 404 });
    }

    const links = await db.serviceLink.findMany({
      where: { sourceProjectId: id },
      include: {
        targetProject: {
          select: {
            id: true,
            name: true,
            slug: true,
            dnsName: true,
            containerPort: true,
          },
        },
      },
    });

    const enrichedLinks = links.map((link) => ({
      ...link,
      resolvedUrl: `${link.protocol}://${link.targetProject.dnsName ?? link.targetProject.slug}:${link.targetProject.containerPort}`,
    }));

    return Response.json({ links: enrichedLinks }, { status: 200 });
  } catch (err) {
    console.error("error from GET /api/projects/[id]/links:", err);
    return Response.json(
      { error: "Something went wrong, try again later" },
      { status: 500 }
    );
  }
}

export async function POST(
  req: Request,
  context: RouteContext
): Promise<Response> {
  const { session, error } = await requireSession();
  if (error) return error;

  const { id } = await context.params;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = CreateServiceLinkSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: "Invalid service link payload", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const { targetProjectId, envKey, protocol } = parsed.data;

  // Rule 1: No self-linking
  if (id === targetProjectId) {
    return Response.json(
      { error: "A project cannot link to itself" },
      { status: 400 }
    );
  }

  try {
    // Rule 2: Verify both projects exist and belong to this user
    const [sourceProject, targetProject] = await Promise.all([
      db.project.findFirst({
        where: { id, userId: session.user.id },
        select: { id: true, workspaceId: true, nodeId: true },
      }),
      db.project.findFirst({
        where: { id: targetProjectId, userId: session.user.id },
        select: {
          id: true,
          name: true,
          slug: true,
          dnsName: true,
          containerPort: true,
          workspaceId: true,
          nodeId: true,
        },
      }),
    ]);

    if (!sourceProject) {
      return Response.json(
        { error: "Source project not found" },
        { status: 404 }
      );
    }

    if (!targetProject) {
      return Response.json(
        { error: "Target project not found" },
        { status: 404 }
      );
    }

    // Rule 3: Both must belong to the same non-null workspace and node
    if (
      !sourceProject.workspaceId ||
      !targetProject.workspaceId ||
      sourceProject.workspaceId !== targetProject.workspaceId ||
      sourceProject.nodeId !== targetProject.nodeId
    ) {
      return Response.json(
        {
          error:
            "Both projects must belong to the same workspace and server node to link via internal DNS",
        },
        { status: 400 }
      );
    }

    // Rule 4: Create the link (Prisma P2002 guards duplicate envKey)
    const link = await db.serviceLink.create({
      data: {
        sourceProjectId: id,
        targetProjectId,
        envKey,
        protocol,
      },
      include: {
        targetProject: {
          select: {
            id: true,
            name: true,
            slug: true,
            dnsName: true,
            containerPort: true,
          },
        },
      },
    });

    const resolvedUrl = `${link.protocol}://${link.targetProject.dnsName ?? link.targetProject.slug}:${link.targetProject.containerPort}`;

    return Response.json(
      { link: { ...link, resolvedUrl } },
      { status: 201 }
    );
  } catch (err: unknown) {
    if (
      typeof err === "object" &&
      err !== null &&
      "code" in err &&
      err.code === "P2002"
    ) {
      return Response.json(
        {
          error: `An environment variable link for "${envKey}" already exists on this project`,
        },
        { status: 409 }
      );
    }

    console.error("error from POST /api/projects/[id]/links:", err);
    return Response.json(
      { error: "Something went wrong, try again later" },
      { status: 500 }
    );
  }
}
