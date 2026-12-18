import { z } from "zod";

const dockerSafeNameRegex = /^[a-zA-Z0-9_.-]+$/;
const envKeyRegex = /^[A-Z_][A-Z0-9_]*$/;

// 1. Enums
export const NodeStatusEnum = z.enum(["ONLINE", "OFFLINE", "DEGRADED"]);
export type NodeStatus = z.infer<typeof NodeStatusEnum>;

export const DeploymentStatusEnum = z.enum([
  "QUEUED",
  "CLONING",
  "BUILDING",
  "DEPLOYING",
  "RUNNING",
  "FAILED",
]);
export type DeploymentStatus = z.infer<typeof DeploymentStatusEnum>;

export const DeploymentTriggerEnum = z.enum([
  "MANUAL",
  "GIT_PUSH",
  "ENV_RESTART",
  "NODE_MIGRATION",
]);
export type DeploymentTrigger = z.infer<typeof DeploymentTriggerEnum>;

export const DetectedRuntimeEnum = z.enum([
  "dockerfile",
  "nextjs",
  "static-vite",
  "nodejs",
  "python",
]);
export type DetectedRuntime = z.infer<typeof DetectedRuntimeEnum>;

// 2. Node Telemetry (GET /health on Host Agent)
export const NodeHealthResponseSchema = z.object({
  status: z.enum(["ONLINE", "DEGRADED"]),
  hostname: z.string(),
  dockerRunning: z.boolean(),
  nginxRunning: z.boolean(),
  totalRamMb: z.number(),
  freeRamMb: z.number(),
  cpuPercent: z.number(),
  activeContainers: z.number(),
  freeDiskGb: z.number().optional(),
  cpuCount: z.number().int().optional(),
});
export type NodeHealthResponse = z.infer<typeof NodeHealthResponseSchema>;

// 3. Deploy & Fast-Restart Payloads (POST /deploy on Host Agent)
export const DeployRequestSchema = z.object({
  deploymentId: z.string(),
  projectSlug: z.string(),
  subdomain: z.string(),
  repoUrl: z.string().url(),
  branch: z.string(),
  commitSha: z.string().optional(),
  githubToken: z.string().optional(),
  hostPort: z.number().int().min(10000).max(20000),
  envVars: z.record(z.string(), z.string()),
  networkName: z
    .string()
    .min(1)
    .regex(dockerSafeNameRegex, "Invalid Docker network name")
    .optional(),
  mode: z.enum(["FULL_BUILD", "ENV_RESTART"]),
  existingImageTag: z.string().optional(),
  callbackUrl: z.string().url(),
});
export type DeployRequest = z.infer<typeof DeployRequestSchema>;

export const DeployAcceptedResponseSchema = z.object({
  accepted: z.literal(true),
  deploymentId: z.string(),
});
export type DeployAcceptedResponse = z.infer<typeof DeployAcceptedResponseSchema>;

// 4. SSE Log Stream Events
export const LogEventSchema = z.object({
  deploymentId: z.string(),
  timestamp: z.string(),
  stream: z.enum(["stdout", "stderr", "system"]),
  status: DeploymentStatusEnum.optional(),
  message: z.string(),
});
export type LogEvent = z.infer<typeof LogEventSchema>;

// 5. Agent Completion Webhook (POST /api/webhooks/agent)
export const AgentCallbackSchema = z.object({
  deploymentId: z.string(),
  status: z.enum(["RUNNING", "FAILED"]),
  commitSha: z.string().optional(),
  detectedRuntime: DetectedRuntimeEnum.optional(),
  imageTag: z.string().optional(),
  buildLogs: z.string(),
  errorMessage: z.string().optional(),
});
export type AgentCallback = z.infer<typeof AgentCallbackSchema>;

// 6. Container Controls
export const ContainerActionEnum = z.enum(["start", "stop", "restart"]);
export type ContainerAction = z.infer<typeof ContainerActionEnum>;

export const ContainerControlResponseSchema = z.object({
  ok: z.literal(true),
  containerId: z.string(),
  action: ContainerActionEnum,
});
export type ContainerControlResponse = z.infer<typeof ContainerControlResponseSchema>;

export const ContainerControlRequestSchema = z.object({
  action: ContainerActionEnum,
});
export type ContainerControlRequest = z.infer<typeof ContainerControlRequestSchema>;

// 7. One-Click Postgres Provisioning (POST /databases on Host Agent)
export const DatabaseEngineEnum = z.enum(["POSTGRES", "MONGO"]);
export type DatabaseEngine = z.infer<typeof DatabaseEngineEnum>;

export const CreateDatabaseRequestSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2)
    .max(40)
    .regex(/^[a-z0-9-]+$/, "Name must contain only lowercase letters, numbers, and hyphens"),
  engine: DatabaseEngineEnum,
  nodeId: z.string().min(1),
  dbName: z
    .string()
    .trim()
    .min(1)
    .max(32)
    .regex(/^[a-zA-Z0-9_]+$/)
    .optional(),
});
export type CreateDatabaseRequest = z.infer<typeof CreateDatabaseRequestSchema>;

export const CreateDatabaseResponseSchema = z.object({
  created: z.literal(true),
  dbName: z.string(),
  dbUser: z.string(),
  port: z.number().default(5432),
});
export type CreateDatabaseResponse = z.infer<typeof CreateDatabaseResponseSchema>;

export const ProvisionDatabaseAgentPayloadSchema = z.object({
  instanceId: z.string().min(1),
  engine: DatabaseEngineEnum,
  hostPort: z.number().int().min(1024).max(65535),
  dbName: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[a-zA-Z0-9_]+$/),
  dbUser: z
    .string()
    .min(1)
    .max(32)
    .regex(/^[a-zA-Z0-9_]+$/),
  password: z.string().min(16).max(128),
  isDemo: z.boolean().default(false),
});
export type ProvisionDatabaseAgentPayload = z.infer<
  typeof ProvisionDatabaseAgentPayloadSchema
>;

export const ProvisionDatabaseAgentResponseSchema = z.object({
  containerId: z.string().min(12),
  volumeName: z.string().min(1),
  status: z.string(),
});
export type ProvisionDatabaseAgentResponse = z.infer<
  typeof ProvisionDatabaseAgentResponseSchema
>;

// 8. Project-Database Links & Docker Networking
export const ProjectDatabaseLinkSchema = z.object({
  databaseId: z.string().min(1),
  envKey: z
    .string()
    .trim()
    .regex(
      envKeyRegex,
      "Environment variable key must be uppercase letters, numbers, or underscores and cannot start with a number"
    )
    .default("DATABASE_URL"),
});
export type ProjectDatabaseLink = z.infer<typeof ProjectDatabaseLinkSchema>;

export const ProjectDatabaseLinksSchema = z
  .array(ProjectDatabaseLinkSchema)
  .refine(
    (links) => {
      const dbIds = new Set(links.map((l) => l.databaseId));
      const envKeys = new Set(links.map((l) => l.envKey));
      return dbIds.size === links.length && envKeys.size === links.length;
    },
    {
      message: "Duplicate databaseId or envKey in databaseLinks",
    }
  );
export type ProjectDatabaseLinks = z.infer<typeof ProjectDatabaseLinksSchema>;

export const NetworkAttachPayloadSchema = z.object({
  networkName: z
    .string()
    .min(1)
    .regex(dockerSafeNameRegex, "Invalid Docker network name"),
  containerId: z
    .string()
    .min(1)
    .regex(dockerSafeNameRegex, "Invalid Docker container ID or name"),
});
export type NetworkAttachPayload = z.infer<typeof NetworkAttachPayloadSchema>;
