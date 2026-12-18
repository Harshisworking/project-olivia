import { UserRole } from "@prisma/client";
import { db } from "@/lib/db";
import { decryptSecret } from "@/lib/crypto";

const REAP_INTERVAL_MS = 5 * 60 * 1000;
let lastReapAt = 0;

export async function reapExpiredDemos(): Promise<void> {
  const now = Date.now();
  if (now - lastReapAt < REAP_INTERVAL_MS) return;
  lastReapAt = now;

  try {
    const expiredUsers = await db.user.findMany({
      where: {
        role: UserRole.DEMO,
        expiresAt: { lt: new Date(now) },
      },
      include: {
        projects: {
          include: { node: true },
        },
        databases: {
          include: { node: true },
        },
      },
    });

    for (const user of expiredUsers) {
      for (const project of user.projects) {
        if (!project.containerId) continue;

        try {
          const agentSecret = decryptSecret(project.node.agentSecret);
          const url = `http://${project.node.tailscaleIp}:${project.node.agentPort}/containers/${encodeURIComponent(project.containerId)}?subdomain=${encodeURIComponent(project.subdomain)}`;

          await fetch(url, {
            method: "DELETE",
            headers: {
              "x-agent-secret": agentSecret,
              Authorization: `Bearer ${agentSecret}`,
            },
            signal: AbortSignal.timeout(8000),
          });
        } catch {}
      }

      for (const database of user.databases) {
        try {
          const agentSecret = decryptSecret(database.node.agentSecret);
          const url = `http://${database.node.tailscaleIp}:${database.node.agentPort}/databases/${encodeURIComponent(database.id)}`;

          await fetch(url, {
            method: "DELETE",
            headers: {
              "x-agent-secret": agentSecret,
              Authorization: `Bearer ${agentSecret}`,
            },
            signal: AbortSignal.timeout(8000),
          });
        } catch {}
      }

      await db.user.delete({ where: { id: user.id } }).catch(() => {});
    }
  } catch (err) {
    console.error("[reapExpiredDemos] Failed:", err);
  }
}
