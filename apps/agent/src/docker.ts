import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ContainerAction, DetectedRuntime, ProvisionDatabaseAgentPayload, ProvisionDatabaseAgentResponse } from "@olivia/shared";
import { detectAndPrepareDockerfile, DetectionResult } from "./detector.js";
import { runCommand } from "./runner.js";

export interface DeployOptions {
    deploymentId: string;
    projectSlug: string;
    repoUrl: string;
    branch: string;
    hostPort: number;
    envVars?: Record<string, string>;
    onLog: (line: string) => void;
    networkName?:string;
}

export interface DeployResult {
    containerId: string;
    imageTag: string;
    runtime: DetectedRuntime;
    containerPort: number;
    generatedDockerfile: boolean;
}

async function cloneRepo(repoUrl: string, branch: string, workspaceDir: string, onLog: (line: string) => void): Promise<void> {
    if (fs.existsSync(workspaceDir)) {
        fs.rmSync(workspaceDir, { recursive: true, force: true });
    }

    fs.mkdirSync(path.dirname(workspaceDir), { recursive: true });

    try {
        onLog(`Cloning ${repoUrl} (branch: ${branch})...`);
        await runCommand("git", ["clone", "--depth", "1", "--branch", branch, repoUrl, workspaceDir], { timeoutMs: 60_000, onStdout: onLog, onStderr: onLog })
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        onLog(`Git clone failed: ${message}`);
        throw err;
    }
}


async function buildImage(workspaceDir: string, imageTag: string, onLog: (line: string) => void): Promise<DetectionResult> {
    try {
        onLog(`Auto Detecting the project requirements and custom dockerfile`);
        const detection = detectAndPrepareDockerfile(workspaceDir);

        onLog(`Building the Project...`);
        await runCommand("docker", ["build", "-t", imageTag, workspaceDir], { timeoutMs: 300_000, onStdout: onLog, onStderr: onLog });
        return detection;
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        onLog(`Build process failed: ${message}`);
        throw err;
    }
}

async function startSandboxedContainer(opts: DeployOptions, containerPort: number, imageTag: string,networkName?:string): Promise<string> {
    const containerName = `olivia-app-${opts.projectSlug}`;
    let envFilePath: string | undefined;
    try {
        await runCommand("docker", ["rm", "-f", containerName]).catch(() => { });
        const envEntries = Object.entries(opts.envVars ?? {});
        if (envEntries.length > 0) {
            const envContent = envEntries.map(([k, v]) => `${k}=${v}`).join("\n");
            envFilePath = path.join(os.tmpdir(), `olivia-env-${opts.deploymentId}.env`);
            fs.writeFileSync(envFilePath, envContent);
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

        if(networkName) {
            await ensureDockerNetwork(networkName);
            args.push("--network",networkName);
        };
        args.push(imageTag);


        const result = await runCommand("docker", args);
        return result.stdout.trim();
    } finally {
        if (envFilePath) {
            fs.rmSync(envFilePath, { force: true });
        }
    }
}


export async function deployContainer(opts: DeployOptions): Promise<DeployResult> {
    const workspaceDir = path.join(os.tmpdir(), "olivia-builds", opts.deploymentId);
    const imageTag = `olivia-${opts.projectSlug}:${opts.deploymentId}`;
    try {
        await cloneRepo(opts.repoUrl, opts.branch, workspaceDir, opts.onLog);
        const detection = await buildImage(workspaceDir, imageTag, opts.onLog);

        opts.onLog(`Starting sandboxed container on 127.0.0.1:${opts.hostPort}...`);
        const containerId = await startSandboxedContainer(opts, detection.containerPort, imageTag, opts.networkName);


        opts.onLog(`Container started successfully (${containerId.slice(0, 12)})`);

        return {
            containerId,
            imageTag,
            runtime: detection.runtime,
            containerPort: detection.containerPort,
            generatedDockerfile: detection.generatedDockerfile,
        };
    } finally {
        fs.rmSync(workspaceDir, { recursive: true, force: true });
    }
}

export async function controlContainer(containerId: string, action: ContainerAction): Promise<void> {
    if (!/^[a-zA-Z0-9_.-]+$/.test(containerId)) {
        throw new Error("Invalid container ID");
    }

    await runCommand("docker", [action, containerId], { timeoutMs: 20000 });
}

export async function provisionDatabaseContainer(
    payload: ProvisionDatabaseAgentPayload
): Promise<ProvisionDatabaseAgentResponse> {
    const containerName = `olivia-db-${payload.instanceId}`;
    const volumeName = `olivia-vol-${payload.instanceId}`;

    if (
        !/^[a-zA-Z0-9_.-]+$/.test(containerName) ||
        !/^[a-zA-Z0-9_.-]+$/.test(volumeName)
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

        if (payload.engine === "POSTGRES") {
            args.push(
                "-p",
                `${payload.hostPort}:5432`,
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
                `${payload.hostPort}:27017`,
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
        await runCommand("docker", ["volume", "rm", "-f", volumeName], {
            timeoutMs: 15_000,
        }).catch(() => { });
        throw error;
    }
}

export async function removeDockerVolume(volumeName: string): Promise<void> {
    if (!/^[a-zA-Z0-9_.-]+$/.test(volumeName) || !volumeName.startsWith("olivia-vol-")) {
        throw new Error("Invalid volume name");
    }
    try { await runCommand("docker", ["volume", "rm", "-f", volumeName], { timeoutMs: 30_000 }) } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        if (msg.includes("No such volume")) {
            return;
        }
        throw error;
    }
}

export async function ensureDockerNetwork(networkName: string): Promise<void> {
    if (!/^[a-zA-Z0-9_.-]+$/.test(networkName)) {
        throw new Error("Invalid network name");
    }
    try {
        await runCommand("docker", ["network", "inspect", networkName], { timeoutMs: 10000 });
    } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        if (msg.includes("No such network") || msg.includes("not found")) {
            try {
                await runCommand("docker", ["network", "create", "--driver", "bridge", networkName], { timeoutMs: 10000 });
            } catch (createError) {
                const createMsg = createError instanceof Error ? createError.message : String(createError);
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


export async function attachContainerToNetwork(networkName:string, containerId:string):Promise<void>{
    if (!/^[a-zA-Z0-9_.-]+$/.test(networkName)) {
        throw new Error("Invalid network name");
    }

    if (!/^[a-zA-Z0-9_.-]+$/.test(containerId)) {
        throw new Error("Invalid containerId");
    }

    await ensureDockerNetwork(networkName);

    try{
        await runCommand("docker", ["network", "connect", networkName, containerId], { timeoutMs: 10000 });
    }catch(error){
        const msg = error instanceof Error ? error.message : String(error);
        if (msg.includes("already exists in network") || msg.includes("already attached")) {
            return;
        }
        throw error;
    }

}
