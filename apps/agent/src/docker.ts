import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
    ContainerAction,
    DetectedRuntime,
    ProvisionDatabaseAgentPayload,
    ProvisionDatabaseAgentResponse,
} from "@olivia/shared";
import { detectAndPrepareDockerfile, DetectionResult } from "./detector.js";
import { runCommand } from "./runner.js";

const DOCKER_SAFE_NAME_REGEX = /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/;
const DNS_NAME_REGEX = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/;

export interface DeployOptions {
    deploymentId: string;
    projectSlug: string;
    repoUrl: string;
    branch: string;
    hostPort: number;
    envVars?: Record<string, string>;
    onLog: (line: string) => void;
    networkName?: string;
    networkAlias?: string;
    gitToken?: string;
}

export interface DeployResult {
    containerId: string;
    imageTag: string;
    runtime: DetectedRuntime;
    containerPort: number;
    generatedDockerfile: boolean;
}

async function cloneRepo(
    repoUrl: string,
    branch: string,
    workspaceDir: string,
    onLog: (line: string) => void,
    gitToken?: string
): Promise<void> {
    if (fs.existsSync(workspaceDir)) {
        fs.rmSync(workspaceDir, { recursive: true, force: true });
    }

    fs.mkdirSync(path.dirname(workspaceDir), { recursive: true });

    const authedUrl =
        gitToken && repoUrl.startsWith("https://")
            ? repoUrl.replace("https://", `https://x-access-token:${gitToken}@`)
            : repoUrl;

    const sanitize = (text: string) =>
        gitToken ? text.replaceAll(gitToken, "***") : text;

    try {
        onLog(`Cloning ${repoUrl} (branch: ${branch})...`);
        await runCommand(
            "git",
            ["clone", "--depth", "1", "--branch", branch, authedUrl, workspaceDir],
            {
                timeoutMs: 60_000,
                onStdout: (line) => onLog(sanitize(line)),
                onStderr: (line) => onLog(sanitize(line)),
            }
        );
    } catch (err) {
        const message = sanitize(err instanceof Error ? err.message : String(err));
        onLog(`Git clone failed: ${message}`);
        throw new Error(message);
    }
}

async function buildImage(
    workspaceDir: string,
    imageTag: string,
    onLog: (line: string) => void,
    envVars?: Record<string, string>
): Promise<DetectionResult> {
    try {
        onLog(`Auto Detecting the project requirements and custom dockerfile`);
        const envKeys = Object.keys(envVars ?? {});
        const detection = detectAndPrepareDockerfile(workspaceDir, envKeys);

        const buildArgs = Object.entries(envVars ?? {})
            .filter(([key]) => key.startsWith("VITE_") || key.startsWith("NEXT_PUBLIC_"))
            .flatMap(([key, value]) => ["--build-arg", `${key}=${value}`]);

        onLog(`Building the Project...`);
        await runCommand("docker", ["build", ...buildArgs, "-t", imageTag, workspaceDir], {
            timeoutMs: 300_000,
            onStdout: onLog,
            onStderr: onLog,
        });
        return detection;
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        onLog(`Build process failed: ${message}`);
        throw err;
    }
}

function buildEnvFileContent(envVars: Record<string, string>): string {
    return Object.entries(envVars)
        .map(([k, v]) => {
            if (/[\r\n]/.test(k) || /[\r\n]/.test(v)) {
                throw new Error(`Invalid newline character in environment variable "${k}"`);
            }
            return `${k}=${v}`;
        })
        .join("\n");
}

async function startSandboxedContainer(
    opts: DeployOptions,
    containerPort: number,
    imageTag: string,
    networkName?: string,
    networkAlias?: string
): Promise<string> {
    const containerName = `olivia-app-${opts.projectSlug}`;

    // Pre-flight validation & network setup BEFORE touching the live container
    if (!DOCKER_SAFE_NAME_REGEX.test(containerName)) {
        throw new Error("Invalid container name");
    }
    if (!DOCKER_SAFE_NAME_REGEX.test(opts.deploymentId)) {
        throw new Error("Invalid deployment ID");
    }
    if (networkName) {
        if (!DOCKER_SAFE_NAME_REGEX.test(networkName)) {
            throw new Error("Invalid network name");
        }
        if (networkAlias && !DNS_NAME_REGEX.test(networkAlias)) {
            throw new Error("Invalid network alias");
        }
        await ensureDockerNetwork(networkName);
    }

    const envEntries = Object.entries(opts.envVars ?? {});
    const envContent =
        envEntries.length > 0 ? buildEnvFileContent(opts.envVars ?? {}) : undefined;

    let envFilePath: string | undefined;
    try {
        if (envContent !== undefined) {
            envFilePath = path.join(os.tmpdir(), `olivia-env-${opts.deploymentId}.env`);
            fs.writeFileSync(envFilePath, envContent, { mode: 0o600 });
        }

        const args: string[] = [
            "run",
            "-d",
            "--name",
            containerName,
            "--restart",
            "unless-stopped",
            "-p",
            `127.0.0.1:${opts.hostPort}:${containerPort}`,
            "--memory=512m",
            "--cpus=0.5",
            "--pids-limit=100",
            "--cap-drop=ALL",
            "--cap-add=NET_BIND_SERVICE",
            "--cap-add=SETUID",
            "--cap-add=SETGID",
            "--cap-add=CHOWN",
            "--security-opt=no-new-privileges",
            "--read-only",
            "--tmpfs",
            "/tmp:rw,noexec,nosuid,size=64m",
            "--tmpfs",
            "/var/run:rw,noexec,nosuid,size=16m",
            "--tmpfs",
            "/var/cache/nginx:rw,noexec,nosuid,size=64m",
            "--tmpfs",
            "/app/.next/cache:rw,noexec,nosuid,size=128m",
        ];

        if (envFilePath) {
            args.push("--env-file", envFilePath);
        }

        if (networkName) {
            args.push("--network", networkName);
            if (networkAlias) {
                args.push("--network-alias", networkAlias);
            }
        }

        args.push(imageTag);

        // Remove the old container only after all pre-flight checks & env-file creation succeeded
        await runCommand("docker", ["rm", "-f", containerName]).catch(() => {});

        const result = await runCommand("docker", args);
        return result.stdout.trim();
    } finally {
        if (envFilePath) {
            fs.rmSync(envFilePath, { force: true });
        }
    }
}

export async function deployContainer(opts: DeployOptions): Promise<DeployResult> {
    if (!DOCKER_SAFE_NAME_REGEX.test(opts.projectSlug)) {
        throw new Error("Invalid project slug");
    }
    if (!DOCKER_SAFE_NAME_REGEX.test(opts.deploymentId)) {
        throw new Error("Invalid deployment ID");
    }

    const workspaceDir = path.join(os.tmpdir(), "olivia-builds", opts.deploymentId);
    const imageTag = `olivia-${opts.projectSlug}:${opts.deploymentId}`;
    let imageBuilt = false;

    try {
        await cloneRepo(opts.repoUrl, opts.branch, workspaceDir, opts.onLog, opts.gitToken);
        const detection = await buildImage(workspaceDir, imageTag, opts.onLog, opts.envVars);
        imageBuilt = true;

        opts.onLog(`Starting sandboxed container on 127.0.0.1:${opts.hostPort}...`);
        const containerId = await startSandboxedContainer(
            opts,
            detection.containerPort,
            imageTag,
            opts.networkName,
            opts.networkAlias
        );

        opts.onLog(`Container started successfully (${containerId.slice(0, 12)})`);

        return {
            containerId,
            imageTag,
            runtime: detection.runtime,
            containerPort: detection.containerPort,
            generatedDockerfile: detection.generatedDockerfile,
        };
    } catch (err) {
        if (imageBuilt) {
            await runCommand("docker", ["rmi", "-f", imageTag], {
                timeoutMs: 30_000,
            }).catch(() => {});
        }
        throw err;
    } finally {
        fs.rmSync(workspaceDir, { recursive: true, force: true });
    }
}

export async function controlContainer(
    containerId: string,
    action: ContainerAction
): Promise<void> {
    if (!DOCKER_SAFE_NAME_REGEX.test(containerId)) {
        throw new Error("Invalid container ID");
    }

    await runCommand("docker", [action, containerId], { timeoutMs: 20000 });
}

export async function containerExists(containerId: string): Promise<boolean> {
    if (!DOCKER_SAFE_NAME_REGEX.test(containerId)) {
        return false;
    }
    try {
        await runCommand("docker", ["inspect", containerId], { timeoutMs: 5000 });
        return true;
    } catch {
        return false;
    }
}

export async function provisionDatabaseContainer(
    payload: ProvisionDatabaseAgentPayload
): Promise<ProvisionDatabaseAgentResponse> {
    const containerName = `olivia-db-${payload.instanceId}`;
    const volumeName = `olivia-vol-${payload.instanceId}`;

    if (
        !DOCKER_SAFE_NAME_REGEX.test(containerName) ||
        !DOCKER_SAFE_NAME_REGEX.test(volumeName)
    ) {
        throw new Error("Invalid container name or volume name");
    }

    await runCommand("docker", ["volume", "create", volumeName], {
        timeoutMs: 30_000,
    });

    try {
        const args: string[] = [
            "run",
            "-d",
            "--name",
            containerName,
            "--restart",
            "unless-stopped",
            "--label",
            "olivia.managed=true",
            "--label",
            `olivia.db.instanceId=${payload.instanceId}`,
        ];

        if (payload.isDemo) {
            args.push("--memory=256m", "--cpus=0.5", "--pids-limit=64");
        }

        if (payload.networkName) {
            await ensureDockerNetwork(payload.networkName);
            args.push("--network", payload.networkName);
        }

        if (payload.engine === "POSTGRES") {
            args.push(
                "-p",
                `127.0.0.1:${payload.hostPort}:5432`,
                "-v",
                `${volumeName}:/var/lib/postgresql/data`,
                "-e",
                `POSTGRES_DB=${payload.dbName}`,
                "-e",
                `POSTGRES_USER=${payload.dbUser}`,
                "-e",
                `POSTGRES_PASSWORD=${payload.password}`,
                "postgres:16-alpine"
            );
        } else {
            args.push(
                "-p",
                `127.0.0.1:${payload.hostPort}:27017`,
                "-v",
                `${volumeName}:/data/db`,
                "-e",
                `MONGO_INITDB_ROOT_USERNAME=${payload.dbUser}`,
                "-e",
                `MONGO_INITDB_ROOT_PASSWORD=${payload.password}`,
                "-e",
                `MONGO_INITDB_DATABASE=${payload.dbName}`,
                "mongo:7"
            );
        }

        const result = await runCommand("docker", args, { timeoutMs: 120_000 });
        const containerId = result.stdout.trim();

        if (containerId.length < 12) {
            throw new Error(`Unexpected container ID returned by Docker: "${containerId}"`);
        }

        return {
            containerId,
            volumeName,
            status: "RUNNING",
        };
    } catch (error) {
        await runCommand("docker", ["rm", "-f", containerName], {
            timeoutMs: 15_000,
        }).catch(() => {});
        await runCommand("docker", ["volume", "rm", "-f", volumeName], {
            timeoutMs: 15_000,
        }).catch(() => {});
        throw error;
    }
}

export async function removeDockerVolume(volumeName: string): Promise<void> {
    if (!DOCKER_SAFE_NAME_REGEX.test(volumeName) || !volumeName.startsWith("olivia-vol-")) {
        throw new Error("Invalid volume name");
    }
    try {
        await runCommand("docker", ["volume", "rm", "-f", volumeName], {
            timeoutMs: 30_000,
        });
    } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        if (msg.includes("No such volume")) {
            return;
        }
        throw error;
    }
}

export async function ensureDockerNetwork(networkName: string): Promise<void> {
    if (!DOCKER_SAFE_NAME_REGEX.test(networkName)) {
        throw new Error("Invalid network name");
    }
    try {
        await runCommand("docker", ["network", "inspect", networkName], {
            timeoutMs: 10000,
        });
    } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        if (msg.includes("No such network") || msg.includes("not found")) {
            try {
                await runCommand(
                    "docker",
                    ["network", "create", "--driver", "bridge", networkName],
                    { timeoutMs: 10000 }
                );
            } catch (createError) {
                const createMsg =
                    createError instanceof Error ? createError.message : String(createError);
                if (createMsg.includes("already exists")) {
                    return;
                }
                throw createError;
            }
            return;
        }
        throw error;
    }
}

export async function removeDockerNetwork(networkName: string): Promise<void> {
    if (!DOCKER_SAFE_NAME_REGEX.test(networkName) || !networkName.startsWith("olivia-net-")) {
        throw new Error("Invalid network name");
    }
    try {
        await runCommand("docker", ["network", "rm", networkName], {
            timeoutMs: 10000,
        });
    } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        if (msg.includes("No such network") || msg.includes("not found")) {
            return;
        }
        throw error;
    }
}

export async function attachContainerToNetwork(
    networkName: string,
    containerId: string,
    alias?: string
): Promise<void> {
    if (!DOCKER_SAFE_NAME_REGEX.test(networkName)) {
        throw new Error("Invalid network name");
    }

    if (!DOCKER_SAFE_NAME_REGEX.test(containerId)) {
        throw new Error("Invalid containerId");
    }

    await ensureDockerNetwork(networkName);

    const args = ["network", "connect"];
    if (alias) {
        if (!DNS_NAME_REGEX.test(alias)) {
            throw new Error("Invalid network alias");
        }
        args.push("--alias", alias);
    }
    args.push(networkName, containerId);

    try {
        await runCommand("docker", args, { timeoutMs: 10000 });
    } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        if (
            msg.includes("already exists in network") ||
            msg.includes("already attached")
        ) {
            return;
        }
        throw error;
    }
}
