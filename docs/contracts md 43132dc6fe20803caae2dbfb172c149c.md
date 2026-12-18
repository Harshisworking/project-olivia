# contracts.md

# [03-contracts.md](http://03-contracts.md/) — Project Olivia API & Shared Contracts (`@olivia/shared`)

## 1. Authentication & Security Headers

- **Control Plane -> Host Agent:** Every request to `http://<tailscaleIp>:9876/*` must include:
`Authorization: Bearer <node.agentSecret>`
- **Host Agent -> Control Plane Callback:** Webhook calls to `POST /api/webhooks/agent` must include:
`Authorization: Bearer <node.agentSecret>`
- **GitHub -> Control Plane Webhook:** `POST /api/webhooks/github` verifies `X-Hub-Signature-256` against `project.webhookSecret`.

## 2. Shared TypeScript / Zod Schemas (`packages/shared/src/schemas.ts`)

### A. Node Telemetry (`GET /health` on Host Agent)

```tsx
export const NodeHealthResponseSchema = z.object({
  status: z.enum(["ONLINE", "DEGRADED"]),
  hostname: z.string(),
  dockerRunning: z.boolean(),
  nginxRunning: z.boolean(),
  totalRamMb: z.number(),
  freeRamMb: z.number(),
  cpuPercent: z.number(),
  activeContainers: z.number(),
});
```

### B. Deploy & Fast-Restart Payloads (`POST /deploy` on Host Agent)

```tsx
export const DeployRequestSchema = z.object({
  deploymentId: z.string(),
  projectSlug: z.string(),
  subdomain: z.string(),
  repoUrl: z.string().url(),
  branch: z.string(),
  commitSha: z.string().optional(),
  githubToken: z.string().optional(), // Decrypted PAT/OAuth token for private clone
  hostPort: z.number().int().min(10000).max(20000),
  envVars: z.record(z.string(), z.string()), // Decrypted KEY:VALUE pairs
  mode: z.enum(["FULL_BUILD", "ENV_RESTART"]),
  existingImageTag: z.string().optional(), // Required when mode === "ENV_RESTART"
  callbackUrl: z.string().url(), // e.g., [<https://olivia.dragoleo.site/api/webhooks/agent>](<https://olivia.dragoleo.site/api/webhooks/agent>)
});

export const DeployAcceptedResponseSchema = z.object({
  accepted: z.literal(true),
  deploymentId: z.string(),
});
```

### C. One-Click Postgres Provisioning (`POST /databases` & `DELETE /databases/:dbName` on Host Agent)

```tsx
export const CreateDatabaseRequestSchema = z.object({
  dbName: z.string().regex(/^[a-z0-9_]+$/),
  dbUser: z.string().regex(/^[a-z0-9_]+$/),
  dbPassword: z.string().min(16),
});

export const CreateDatabaseResponseSchema = z.object({
  created: z.literal(true),
  dbName: z.string(),
  dbUser: z.string(),
  port: z.number().default(5432),
});
```

### D. Project Lifecycle Actions (`apps/agent`)

- `POST /projects/:slug/stop` -> `{ stopped: true }`
- `DELETE /projects/:slug` -> Removes container, image, and `/etc/nginx/conf.d/olivia-<subdomain>.conf`, reloads Nginx -> `{ deleted: true }`

### E. SSE Log Stream Events (`GET /deployments/:id/logs` & `/api/deployments/:id/stream`)

```tsx
export const LogEventSchema = z.object({
  deploymentId: z.string(),
  timestamp: z.string(), // ISO-8601
  stream: z.enum(["stdout", "stderr", "system"]),
  status: z.enum(["QUEUED", "CLONING", "BUILDING", "DEPLOYING", "RUNNING", "FAILED"]).optional(),
  message: z.string(),
});
```

### F. Agent Completion Webhook (`POST /api/webhooks/agent` on Control Plane)

```tsx
export const AgentCallbackSchema = z.object({
  deploymentId: z.string(),
  status: z.enum(["RUNNING", "FAILED"]),
  commitSha: z.string().optional(),
  detectedRuntime: z.string().optional(),
  imageTag: z.string().optional(),
  buildLogs: z.string(),
  errorMessage: z.string().optional(),
});
```

## 3. Control Plane REST Endpoints (`apps/web/src/app/api/...`)

- `GET /api/github/repos` — Lists authenticated user's repos & branches via GitHub API.
- `GET /api/nodes` & `POST /api/nodes` — Lists nodes (triggering live `/health` poll) & registers new nodes.
- `POST /api/projects` — Creates project, allocates `hostPort`, registers GitHub push webhook, triggers initial deployment.
- `POST /api/projects/:id/deploy` — Triggers manual redeploy (`FULL_BUILD`).
- `PUT /api/projects/:id/env` — Encrypts & saves `EnvVar` rows, triggers fast `ENV_RESTART` on agent.
- `DELETE /api/projects/:id` — Calls Agent `DELETE /projects/:slug`, deletes GitHub webhook, cascades DB delete.
- `GET /api/deployments/:id/stream` — SSE proxy streaming live build logs from Agent to browser (or replaying persisted `buildLogs` if already finished).
- `POST /api/databases` & `DELETE /api/databases/:id` — Provisions/drops logical Postgres DB on an `isAlwaysOn` node.
- `POST /api/webhooks/github` — Receives GitHub `push` events, verifies HMAC signature, triggers `GIT_PUSH` deployment.
- `POST /api/webhooks/agent` — Receives final build status + logs from Agent, updates `Deployment` & `Project`, prunes logs older than 10 deployments.