import { NodeHealthResponse } from "@olivia/shared";
import os from "node:os";
import fs from "node:fs/promises";
import { runCommand } from "./runner.js";

export async function agentInfo(): Promise<NodeHealthResponse> {
  const hostname = os.hostname();
  const cpuCount = os.cpus().length;
  const totalRamMb = Math.round(os.totalmem() / (1024 * 1024));
  const freeRamMb = Math.round(os.freemem() / (1024 * 1024));
  const load = os.loadavg()[0] ?? 0;
  const cpuPercent =
    process.platform === "win32" || cpuCount === 0
      ? 0
      : Math.min(100, Math.round((load / cpuCount) * 100));

  const [freeDiskGb, dockerState, nginxRunning] = await Promise.all([
    getFreeDiskGb(),
    getDockerState(),
    checkNginxRunning(),
  ]);

  const status: "ONLINE" | "DEGRADED" =
    dockerState.dockerRunning && nginxRunning ? "ONLINE" : "DEGRADED";

  return {
    status,
    hostname,
    dockerRunning: dockerState.dockerRunning,
    nginxRunning,
    totalRamMb,
    freeRamMb,
    cpuPercent,
    activeContainers: dockerState.activeContainers,
    freeDiskGb,
    cpuCount,
  };
}

async function getFreeDiskGb(): Promise<number | undefined> {
  try {
    const stats = await fs.statfs(process.cwd());
    return Math.round(((stats.bavail * stats.bsize) / 1024 ** 3) * 10) / 10;
  } catch {
    return undefined;
  }
}

async function getDockerState(): Promise<{
  dockerRunning: boolean;
  activeContainers: number;
}> {
  try {
    await runCommand("docker", ["info"], { timeoutMs: 2000 });
    const res = await runCommand(
      "docker",
      ["ps", "--filter", "name=^/olivia-app-", "--format", "{{.ID}}"],
      { timeoutMs: 2000 }
    );
    const trimmed = res.stdout.trim();
    const activeContainers = trimmed
      ? trimmed.split(/\r?\n/).filter(Boolean).length
      : 0;

    return { dockerRunning: true, activeContainers };
  } catch {
    return { dockerRunning: false, activeContainers: 0 };
  }
}

async function checkNginxRunning(): Promise<boolean> {
  try {
    if (process.platform === "win32") {
      const result = await runCommand(
        "tasklist",
        ["/FI", "IMAGENAME eq nginx.exe"],
        { timeoutMs: 1500 }
      );
      return result.stdout.toLowerCase().includes("nginx.exe");
    }

    await runCommand("pgrep", ["-x", "nginx"], { timeoutMs: 1500 });
    return true;
  } catch {
    return false;
  }
}
