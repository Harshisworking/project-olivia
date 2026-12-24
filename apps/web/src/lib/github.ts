import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const GITHUB_API_BASE = "https://api.github.com";
const GITHUB_API_VERSION = "2022-11-28";

function getPrivateKey(): string {
  const keyPath = process.env.GITHUB_APP_PRIVATE_KEY_PATH;
  if (!keyPath) {
    throw new Error("Missing GITHUB_APP_PRIVATE_KEY_PATH environment variable");
  }

  const resolvedPath = path.resolve(process.cwd(), keyPath);
  if (!fs.existsSync(resolvedPath)) {
    throw new Error(`GitHub App private key not found at: ${resolvedPath}`);
  }

  return fs.readFileSync(resolvedPath, "utf8");
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input).toString("base64url");
}

export function createAppJwt(): string {
  const appId = process.env.GITHUB_APP_ID;
  if (!appId) {
    throw new Error("Missing GITHUB_APP_ID environment variable");
  }

  const privateKey = getPrivateKey();
  const now = Math.floor(Date.now() / 1000);

  const header = base64UrlEncode(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = base64UrlEncode(
    JSON.stringify({
      iat: now - 60, // 60s buffer for clock drift
      exp: now + 540, // 9 minutes (GitHub max is 10)
      iss: appId,
    })
  );

  const signingInput = `${header}.${payload}`;
  const signer = crypto.createSign("RSA-SHA256");
  signer.update(signingInput);
  signer.end();

  const signature = signer.sign(privateKey, "base64url");
  return `${signingInput}.${signature}`;
}

function getGitHubHeaders(token: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": GITHUB_API_VERSION,
  };
}

export interface GitHubInstallationDetails {
  accountLogin: string;
  accountType: string;
}

export async function getInstallationDetails(
  installationId: number
): Promise<GitHubInstallationDetails> {
  const res = await fetch(`${GITHUB_API_BASE}/app/installations/${installationId}`, {
    method: "GET",
    headers: getGitHubHeaders(createAppJwt()),
    cache: "no-store",
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(
      `Failed to fetch GitHub installation ${installationId}: ${res.status} ${body}`
    );
  }

  const data = (await res.json()) as {
    account: { login: string; type: string };
  };

  return {
    accountLogin: data.account.login,
    accountType: data.account.type,
  };
}

export interface GitHubInstallationToken {
  token: string;
  expiresAt: string;
}

export async function getInstallationToken(
  installationId: number
): Promise<GitHubInstallationToken> {
  const res = await fetch(
    `${GITHUB_API_BASE}/app/installations/${installationId}/access_tokens`,
    {
      method: "POST",
      headers: getGitHubHeaders(createAppJwt()),
      cache: "no-store",
    }
  );

  if (!res.ok) {
    const body = await res.text();
    throw new Error(
      `Failed to mint installation token for ${installationId}: ${res.status} ${body}`
    );
  }

  const data = (await res.json()) as {
    token: string;
    expires_at: string;
  };

  return {
    token: data.token,
    expiresAt: data.expires_at,
  };
}
