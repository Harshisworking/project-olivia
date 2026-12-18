export interface ActiveDemoEntry {
  userId: string;
  expiresAt: number;
}

const globalForRateLimit = globalThis as unknown as {
  activeDemoByIp?: Map<string, ActiveDemoEntry>;
};

const activeDemoByIp =
  globalForRateLimit.activeDemoByIp ?? new Map<string, ActiveDemoEntry>();

if (process.env.NODE_ENV !== "production") {
  globalForRateLimit.activeDemoByIp = activeDemoByIp;
}

export function getClientIp(headers: Headers): string {
  return (
    headers.get("cf-connecting-ip")?.trim() ||
    headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    headers.get("x-real-ip")?.trim() ||
    "127.0.0.1"
  );
}

function pruneExpiredDemos(now: number) {
  for (const [ip, entry] of activeDemoByIp.entries()) {
    if (entry.expiresAt <= now) {
      activeDemoByIp.delete(ip);
    }
  }
}

export function getActiveDemoForIp(ip: string): ActiveDemoEntry | null {
  const now = Date.now();
  const entry = activeDemoByIp.get(ip);
  if (!entry) return null;

  if (entry.expiresAt <= now) {
    activeDemoByIp.delete(ip);
    return null;
  }

  return entry;
}

export function registerDemoForIp(
  ip: string,
  userId: string,
  ttlMs = 45 * 60 * 1000
): { allowed: boolean; reason?: string } {
  const now = Date.now();
  pruneExpiredDemos(now);

  const maxGlobalDemos = Number(process.env.DEMO_MAX_ACTIVE_USERS ?? 15);
  if (activeDemoByIp.size >= maxGlobalDemos) {
    return {
      allowed: false,
      reason:
        "All live demo sandboxes are currently occupied. Please try again in a few minutes.",
    };
  }

  activeDemoByIp.set(ip, {
    userId,
    expiresAt: now + ttlMs,
  });

  return { allowed: true };
}