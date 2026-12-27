import { NextRequest, NextResponse } from "next/server";
import crypto from "node:crypto";
import { db } from "@/lib/db";
import { triggerProjectDeploy } from "@/lib/deploy";

function verifyGitHubSignature(
  rawBody: string,
  signatureHeader: string | null,
  secret: string
): boolean {
  if (!signatureHeader || !signatureHeader.startsWith("sha256=")) {
    return false;
  }

  const expected =
    "sha256=" +
    crypto.createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");

  const sigBuffer = Buffer.from(signatureHeader, "utf8");
  const expectedBuffer = Buffer.from(expected, "utf8");

  if (sigBuffer.length !== expectedBuffer.length) {
    return false;
  }

  return crypto.timingSafeEqual(sigBuffer, expectedBuffer);
}

function normalizeRepoUrl(url: string): string {
  return url.trim().toLowerCase().replace(/\.git$/, "").replace(/\/$/, "");
}

function matchesWatchPaths(
  changedFiles: string[],
  watchPaths: string | null
): boolean {
  if (!watchPaths || !watchPaths.trim()) {
    return true;
  }
  const prefixes = watchPaths
    .split(",")
    .map((p) => p.trim().replace(/^\/+|\/+$/g, ""))
    .filter(Boolean);

  if (prefixes.length === 0) return true;

  return changedFiles.some((file) =>
    prefixes.some((prefix) => file === prefix || file.startsWith(`${prefix}/`))
  );
}

export async function POST(req: NextRequest) {
  const secret = process.env.GITHUB_WEBHOOK_SECRET;
  if (!secret) {
    return NextResponse.json(
      { error: "Webhook secret not configured" },
      { status: 500 }
    );
  }

  const rawBody = await req.text();
  const signature = req.headers.get("x-hub-signature-256");

  if (!verifyGitHubSignature(rawBody, signature, secret)) {
    return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
  }

  const event = req.headers.get("x-github-event");
  if (event === "ping") {
    return NextResponse.json({ ok: true, message: "pong" });
  }
  if (event !== "push") {
    return NextResponse.json({
      ok: true,
      ignored: true,
      reason: `event:${event}`,
    });
  }

  const payload = JSON.parse(rawBody);
  const ref: string = payload.ref ?? "";
  if (!ref.startsWith("refs/heads/")) {
    return NextResponse.json({
      ok: true,
      ignored: true,
      reason: "not-a-branch-push",
    });
  }

  const branch = ref.replace("refs/heads/", "");
  const cloneUrl = normalizeRepoUrl(payload.repository?.clone_url ?? "");

  const changedFiles = Array.from(
    new Set<string>(
      (payload.commits ?? []).flatMap(
        (c: { added?: string[]; modified?: string[]; removed?: string[] }) => [
          ...(c.added ?? []),
          ...(c.modified ?? []),
          ...(c.removed ?? []),
        ]
      )
    )
  );

  const projects = await db.project.findMany({
    where: {
      autoDeploy: true,
      branch,
    },
    include: {
      node: true,
    },
  });

  const matching = projects.filter((p) => {
    if (normalizeRepoUrl(p.repoUrl) !== cloneUrl) return false;
    return matchesWatchPaths(changedFiles, p.watchPaths ?? p.subpath ?? null);
  });

  const triggered: string[] = [];
  const skipped: Array<{ projectId: string; reason: string }> = [];

  for (const project of matching) {
    const result = await triggerProjectDeploy(project.id);
    if (result.ok) {
      triggered.push(project.id);
    } else {
      console.error(
        `[webhook] Deploy failed/skipped for ${project.id} (${project.name}):`,
        result.error
      );
      skipped.push({ projectId: project.id, reason: result.error });
    }
  }

  return NextResponse.json({
    ok: true,
    branch,
    matched: matching.length,
    triggered,
    skipped,
  });
}
