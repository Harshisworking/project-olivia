import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth-guard";
import { db } from "@/lib/db";
import { getInstallationToken } from "@/lib/github";
import type { GitHubRepoSummary } from "@olivia/shared";

interface GitHubApiRepo {
  id: number;
  name: string;
  full_name: string;
  private: boolean;
  default_branch: string;
  clone_url: string;
  updated_at: string;
}

export async function GET(): Promise<Response> {
  const session = await requireSession();
  if (session.error) {
    return NextResponse.json({ error: session.error }, { status: 401 });
  }

  const installations = await db.gitHubInstallation.findMany({
    where: { userId: session.session.user.id },
  });

  if (installations.length === 0) {
    return NextResponse.json({ connected: false, repos: [] });
  }

  const repos: GitHubRepoSummary[] = [];

  for (const inst of installations) {
    try {
      const { token } = await getInstallationToken(inst.installationId);
      const res = await fetch(
        "https://api.github.com/installation/repositories?per_page=100",
        {
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
          },
          cache: "no-store",
        }
      );

      if (!res.ok) continue;

      const data = (await res.json()) as { repositories?: GitHubApiRepo[] };
      for (const repo of data.repositories ?? []) {
        repos.push({
          id: repo.id,
          name: repo.name,
          fullName: repo.full_name,
          private: repo.private,
          defaultBranch: repo.default_branch,
          cloneUrl: repo.clone_url,
          updatedAt: repo.updated_at,
        });
      }
    } catch {
      // Skip installation if token minting fails (e.g., app uninstalled on GitHub)
      continue;
    }
  }

  repos.sort(
    (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
  );

  return NextResponse.json({ connected: true, repos });
}
