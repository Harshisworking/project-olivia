import { requireSession } from "@/lib/auth-guard";
import { db } from "@/lib/db";
import { CreateWorkspaceSchema } from "@olivia/shared";

export async function GET(): Promise<Response> {
    const session = await requireSession();
    if (session.error) {
        return session.error;
    }


    const user = session.session.user;
    const userId = user.id;

    try {
        const result = await db.workspace.findMany({
            where: { userId },
            include: {
                _count: {
                    select: { projects: true, databases: true },
                },
            },
            orderBy: { createdAt: "desc" },
        });

        return Response.json({ result }, { status: 200 });
    } catch (error) {
        console.log("error from GET /api/workspaces:", error);
        return Response.json({ error: "Something went wrong, try again later" }, { status: 500 })
    }
}


function toSlug(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export async function POST(req: Request): Promise<Response> {
  const { session, error } = await requireSession();
  if (error) return error;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = CreateWorkspaceSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: "Invalid workspace payload", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const { name, description, nodeId } = parsed.data;
  const userId = session.user.id;

  try {
    // 1. Verify the target ServerNode exists and belongs to this user
    const node = await db.serverNode.findFirst({
      where: { id: nodeId, userId },
      select: { id: true },
    });

    if (!node) {
      return Response.json({ error: "Server node not found" }, { status: 404 });
    }

    // 2. Build a unique URL-safe slug and Docker bridge network name
    const baseSlug = toSlug(name) || "workspace";
    const suffix = Math.random().toString(36).slice(2, 6);
    const slug = `${baseSlug}-${suffix}`;
    const networkName = `olivia-net-${slug}`;

    // 3. Create the Workspace row
    const workspace = await db.workspace.create({
      data: {
        name,
        description,
        slug,
        networkName,
        nodeId,
        userId,
      },
      include: {
        _count: {
          select: { projects: true, databases: true },
        },
      },
    });

    return Response.json({ workspace }, { status: 201 });
  } catch (err) {
    console.error("error from POST /api/workspaces:", err);
    return Response.json(
      { error: "Something went wrong, try again later" },
      { status: 500 }
    );
  }
}