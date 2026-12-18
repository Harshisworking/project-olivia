import { z } from "zod";
import { decryptSecret } from "@/lib/crypto";
import { db } from "@/lib/db";

const callbackSchema = z.object({
  status: z.enum(["QUEUED", "BUILDING", "DEPLOYING", "LIVE", "RUNNING", "FAILED"]),
  commitSha: z.string().optional(),
  imageTag: z.string().optional(),
  containerId: z.string().optional(),
  errorMsg: z.string().optional(),
  error: z.string().optional(),
  finishedAt: z.string().datetime().optional(),
});

type RouteContext = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: RouteContext): Promise<Response> {
  const { id } = await params;
  const deployment = await db.deployment.findUnique({
    where: { id },
    include: { project: { include: { node: true } } },
  });
  if (!deployment) {
    return Response.json({ error: "Deployment not found" }, { status: 404 });
  }

  const expectedSecret = decryptSecret(deployment.project.node.agentSecret);
  if (request.headers.get("x-agent-secret") !== expectedSecret) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const parsed = callbackSchema.safeParse(await request.json().catch(() => undefined));
  if (!parsed.success) {
    return Response.json(
      { error: "Invalid deployment callback", details: parsed.error.issues },
      { status: 400 },
    );
  }

  const body = parsed.data;
  const status = body.status === "RUNNING" ? "LIVE" : body.status;
  const isFinished = status === "LIVE" || status === "FAILED";
  const finishedAt = body.finishedAt ? new Date(body.finishedAt) : isFinished ? new Date() : undefined;
  const errorMsg = body.errorMsg ?? body.error;

  await db.$transaction(async (transaction) => {
    await transaction.deployment.update({
      where: { id },
      data: {
        status,
        commitSha: body.commitSha,
        imageTag: body.imageTag,
        errorMsg,
        finishedAt,
      },
    });

    if (status === "LIVE" && body.containerId) {
      await transaction.project.update({
        where: { id: deployment.projectId },
        data: { containerId: body.containerId },
      });
    }
  });

  return Response.json({ ok: true });
}
