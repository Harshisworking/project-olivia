import { UserRole } from "@prisma/client";
import { UpdateServiceLinkSchema } from "@olivia/shared";
import { requireSession } from "@/lib/auth-guard";
import { db } from "@/lib/db";

interface RouteContext {
  params: Promise<{ id: string; linkId: string }>;
}

export async function PATCH(
  req: Request,
  context: RouteContext
): Promise<Response> {
  const { session, error } = await requireSession();
  if (error) return error;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = UpdateServiceLinkSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: "Invalid service link payload", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const { id, linkId } = await context.params;
  const isAdmin = session.user.role === UserRole.ADMIN;

  try {
    const existing = await db.serviceLink.findFirst({
      where: {
        id: linkId,
        sourceProjectId: id,
        sourceProject: {
          ...(isAdmin ? {} : { userId: session.user.id }),
        },
      },
      select: { id: true },
    });

    if (!existing) {
      return Response.json({ error: "Service link not found" }, { status: 404 });
    }

    const link = await db.serviceLink.update({
      where: { id: existing.id },
      data: parsed.data,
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
    return Response.json({ link: { ...link, resolvedUrl } }, { status: 200 });
  } catch (err: unknown) {
    if (
      typeof err === "object" &&
      err !== null &&
      "code" in err &&
      err.code === "P2002"
    ) {
      const duplicateKey = parsed.data.envKey ?? "that environment key";
      return Response.json(
        {
          error: `An environment variable link for "${duplicateKey}" already exists on this project`,
        },
        { status: 409 }
      );
    }

    console.error("error from PATCH /api/projects/[id]/links/[linkId]:", err);
    return Response.json(
      { error: "Something went wrong, try again later" },
      { status: 500 }
    );
  }
}

export async function DELETE(
  _req: Request,
  context: RouteContext
): Promise<Response> {
  const { session, error } = await requireSession();
  if (error) return error;

  const { id, linkId } = await context.params;

  try {
    const existing = await db.serviceLink.findFirst({
      where: {
        id: linkId,
        sourceProjectId: id,
        sourceProject: {
          userId: session.user.id,
        },
      },
      select: { id: true },
    });

    if (!existing) {
      return Response.json({ error: "Service link not found" }, { status: 404 });
    }

    await db.serviceLink.delete({
      where: { id: linkId },
    });

    return Response.json({ deleted: true }, { status: 200 });
  } catch (err) {
    console.error("error from DELETE /api/projects/[id]/links/[linkId]:", err);
    return Response.json(
      { error: "Something went wrong, try again later" },
      { status: 500 }
    );
  }
}
