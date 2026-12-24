import fs from "node:fs/promises";
import path from "node:path";
import { exec } from "node:child_process";
import { promisify } from "node:util";

const execAsync = promisify(exec);

const DEFAULT_CONF_DIR =
  process.platform === "win32"
    ? "C:\\nginx\\conf\\sites-enabled"
    : "/etc/nginx/sites-enabled";

const DEFAULT_RELOAD_CMD =
  process.platform === "win32"
    ? "C:\\nginx\\nginx.exe -s reload -p C:\\nginx"
    : "nginx -s reload";

const SLUG_REGEX = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

function getNginxConfig() {
  const confDir = process.env.NGINX_CONF_DIR?.trim() || DEFAULT_CONF_DIR;
  const reloadCmd = process.env.NGINX_RELOAD_CMD?.trim() || DEFAULT_RELOAD_CMD;
  const baseDomain = process.env.OLIVIA_BASE_DOMAIN?.trim() || "dragoleo.site";

  return { confDir, reloadCmd, baseDomain };
}

function validateSlug(slug: string): string {
  const normalized = slug.trim().toLowerCase();
  if (!SLUG_REGEX.test(normalized)) {
    throw new Error(`Invalid subdomain slug: "${slug}"`);
  }
  return normalized;
}

function getVhostPath(slug: string): string {
  const { confDir } = getNginxConfig();
  return path.join(confDir, `olivia-${validateSlug(slug)}.conf`);
}

function buildVhostConfig(hostname: string, targetPort: number): string {
  return `# Managed by Project Olivia - DO NOT EDIT MANUALLY
server {
    listen 80;
    server_name ${hostname};

    location / {
        proxy_pass http://127.0.0.1:${targetPort};
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
`;
}

export async function reloadNginx(): Promise<void> {
  const { reloadCmd } = getNginxConfig();
  await execAsync(reloadCmd, { timeout: 10_000 });
}

export async function writeNginxVhost(
  slug: string,
  targetPort: number
): Promise<{ hostname: string; filePath: string }> {
  const safeSlug = validateSlug(slug);
  if (!Number.isInteger(targetPort) || targetPort < 1 || targetPort > 65535) {
    throw new Error(`Invalid target port: ${targetPort}`);
  }

  const { confDir, baseDomain } = getNginxConfig();
  await fs.mkdir(confDir, { recursive: true });

  const hostname = `${safeSlug}.${baseDomain}`;
  const filePath = getVhostPath(safeSlug);
  const content = buildVhostConfig(hostname, targetPort);

  let previousContent: string | null = null;
  try {
    previousContent = await fs.readFile(filePath, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
      throw err;
    }
  }

  await fs.writeFile(filePath, content, "utf8");
  try {
    await reloadNginx();
  } catch (err) {
    if (previousContent !== null) {
      await fs.writeFile(filePath, previousContent, "utf8").catch(() => {});
    } else {
      await fs.unlink(filePath).catch(() => {});
    }
    throw err;
  }

  return { hostname, filePath };
}

export async function removeNginxVhost(slug: string): Promise<void> {
  const filePath = getVhostPath(slug);

  let removed = false;
  try {
    await fs.unlink(filePath);
    removed = true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
      throw err;
    }
  }

  if (removed) {
    await reloadNginx();
  }
}