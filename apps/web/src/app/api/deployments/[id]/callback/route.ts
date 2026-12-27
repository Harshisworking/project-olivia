import crypto from "node:crypto";
import { z } from "zod";
import { decryptSecret } from "@/lib/crypto";
import { db } from "@/lib/db";

const callbackSchema = z.object({
  status: z.enum(["QUEUED", "BUILDING", "DEPLOYING", "LIVE", "RUNNING", "FAILED"]),
  commitSha: z.string().optional(),
  imageTag: z.string().optional(),
  containerId: z.string().optional(),
  buildLogs: z.string().optional(),
  errorMsg: z.string().optional(),
  error: z.string().optional(),
  finishedAt: z.string().datetime().optional(),
});

const TERMINAL_STATUSES = new Set(["LIVE", "FAILED"]);

function secretsMatch(provided: string | null, expected: string): boolean {
  if (!provided) return false;
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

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

  let expectedSecret: string;
  try {
    expectedSecret = decryptSecret(deployment.project.node.agentSecret);
  } catch {
    return Response.json({ error: "Failed to verify node secret" }, { status: 500 });
  }

  if (!secretsMatch(request.headers.get("x-agent-secret"), expectedSecret)) {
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

  // Prevent out-of-order callbacks from regressing a completed deployment
  if (TERMINAL_STATUSES.has(deployment.status) && !TERMINAL_STATUSES.has(status)) {
    return Response.json({ ok: true, ignored: true });
  }

  const isFinished = TERMINAL_STATUSES.has(status);
  const finishedAt = body.finishedAt
    ? new Date(body.finishedAt)
    : isFinished
      ? new Date()
      : undefined;
  const errorMsg = body.errorMsg ?? body.error;

  await db.$transaction(async (transaction) => {
    await transaction.deployment.update({
      where: { id },
      data: {
        status,
        ...(body.commitSha !== undefined ? { commitSha: body.commitSha } : {}),
        ...(body.imageTag !== undefined ? { imageTag: body.imageTag } : {}),
        ...(body.buildLogs !== undefined ? { buildLogs: body.buildLogs } : {}),
        ...(errorMsg !== undefined ? { errorMsg } : {}),
        ...(finishedAt !== undefined ? { finishedAt } : {}),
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
