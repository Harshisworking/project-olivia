import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth-guard";
import { db } from "@/lib/db";
import { getInstallationDetails } from "@/lib/github";

export async function GET(request: Request): Promise<Response> {
  const session = await requireSession();
  if (session.error) {
    return NextResponse.json({ error: session.error }, { status: 401 });
  }

  const rawInstallationId = new URL(request.url).searchParams.get("installation_id");
  const installationId = rawInstallationId ? Number.parseInt(rawInstallationId, 10) : NaN;

  if (!Number.isInteger(installationId) || installationId <= 0) {
    return NextResponse.json({ error: "Invalid installation_id" }, { status: 400 });
  }

  let details: { accountLogin: string; accountType: string };
  try {
    details = await getInstallationDetails(installationId);
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to fetch GitHub installation details";
    return NextResponse.json({ error: message }, { status: 502 });
  }

  const existing = await db.gitHubInstallation.findUnique({
    where: { installationId },
  });

  if (existing && existing.userId !== session.session.user.id) {
    return NextResponse.json(
      { error: "This GitHub installation is already linked to another user" },
      { status: 403 }
    );
  }

  await db.gitHubInstallation.upsert({
    where: { installationId },
    create: {
      installationId,
      accountLogin: details.accountLogin,
      accountType: details.accountType,
      userId: session.session.user.id,
    },
    update: {
      accountLogin: details.accountLogin,
      accountType: details.accountType,
    },
  });

  const baseUrl =
    process.env.NEXT_PUBLIC_APP_URL ||
    process.env.AUTH_URL ||
    request.url;

  return NextResponse.redirect(new URL("/projects/new?github=connected", baseUrl));

}
