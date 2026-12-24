import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth-guard";
import { db } from "@/lib/db";
import { getInstallationToken } from "@/lib/github";
import type { GitHubBranch } from "@olivia/shared";

interface GitHubApiBranch {
  name: string;
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ owner: string; repo: string }> }
): Promise<Response> {
  const session = await requireSession();
  if (session.error) {
    return NextResponse.json({ error: session.error }, { status: 401 });
  }

  const { owner, repo } = await context.params;

  const installation = await db.gitHubInstallation.findFirst({
    where: {
      userId: session.session.user.id,
      accountLogin: owner,
    },
  });

  if (!installation) {
    return NextResponse.json(
      { error: "No GitHub installation found for this repository owner" },
      { status: 404 }
    );
  }

  try {
    const { token } = await getInstallationToken(installation.installationId);
    const res = await fetch(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/branches?per_page=100`,
      {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28",
        },
        cache: "no-store",
      }
    );

    if (!res.ok) {
      const body = await res.text();
      return NextResponse.json(
        { error: `GitHub API error: ${res.status} ${body}` },
        { status: 502 }
      );
    }

    const data = (await res.json()) as GitHubApiBranch[];
    const branches: GitHubBranch[] = data.map((b) => ({ name: b.name }));

    return NextResponse.json({ branches });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to fetch branches";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
