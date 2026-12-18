import { NextResponse } from "next/server";
import { UserRole } from "@prisma/client";
import { auth } from "@/auth";
import { reapExpiredDemos } from "@/lib/demo-reaper";

export const ROLE_PROJECT_LIMITS: Record<UserRole, number> = {
  ADMIN: 100,
  USER: 5,
  DEMO: 2,
};


export async function requireSession(options?: { requireAdmin?: boolean }) {
  // Fire-and-forget cleanup so API latency stays fast
  void reapExpiredDemos();

  const session = await auth();
  if (!session?.user?.id) {
    return {
      session: null,
      error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
    };
  }

  // Enforce 45-minute sandbox expiration for DEMO users
  if (session.user.role === UserRole.DEMO && session.user.expiresAt) {
    if (new Date(session.user.expiresAt).getTime() <= Date.now()) {
      return {
        session: null,
        error: NextResponse.json(
          { error: "Demo session expired (45-minute limit reached). Start a new demo session." },
          { status: 403 }
        ),
      };
    }
  }

  // Enforce ADMIN-only routes
  if (options?.requireAdmin && session.user.role !== UserRole.ADMIN) {
    return {
      session: null,
      error: NextResponse.json(
        { error: "Forbidden: Admin privileges required" },
        { status: 403 }
      ),
    };
  }

  return { session, error: null };
}